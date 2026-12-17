import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TransactionType } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { PrismaService } from '../prisma/prisma.service';
import { GroupBy, OverviewQueryDto } from './dto/overview-query.dto';
import { OverviewAccountDto, OverviewCategoryDto, OverviewPeriodDto, OverviewSummaryDto, StatisticsOverviewDto } from './dto/overview-response.dto';
import { changeBetween, isValidTimeZone, listPeriods, periodOf, shareOf, toMoney } from './overview.util';

const MAX_RANGE_MS = 366 * 24 * 60 * 60 * 1000;
const ZERO = new Decimal(0);

interface Range {
  from: Date;
  to: Date;
}

type LedgerKind = 'INCOME' | 'EXPENSE' | 'TRANSFER_IN' | 'TRANSFER_OUT' | 'ADJUSTMENT' | 'OPENING' | 'CLOSING';

/** One row per kind. `after` is the signed effect on the balance of everything later than the period. */
interface TotalsRow {
  kind: LedgerKind;
  amount: Decimal;
  count: number;
  after: Decimal;
  previousAmount: Decimal;
  previousCount: number;
  previousAfter: Decimal;
}

interface AccountRow {
  id: string;
  name: string;
  isActive: boolean;
  balance: Decimal;
}

/** One row per account and kind, like TotalsRow but only for the period. */
interface AccountTotalsRow {
  accountId: string;
  kind: LedgerKind;
  amount: Decimal;
  count: number;
  after: Decimal;
}

interface SeriesRow {
  period: string;
  income: Decimal;
  expenses: Decimal;
  delta: Decimal;
}

interface CategoryRow {
  type: TransactionType;
  categoryId: string | null;
  name: string | null;
  subcategoryId: string | null;
  subcategoryName: string | null;
  amount: Decimal;
  previousAmount: Decimal;
}

/** Totals of one period before rounding. */
interface Summary {
  openingBalance: Decimal;
  closingBalance: Decimal;
  income: Decimal;
  expenses: Decimal;
  net: Decimal;
  transfersIn: Decimal;
  transfersOut: Decimal;
  adjustments: Decimal;
  openings: Decimal;
  transactionCount: number;
}

@Injectable()
export class OverviewService {
  constructor(private prisma: PrismaService) {}

  /** `profileMonthStartDay`: the one of the user, used when the query does not send monthStartDay. */
  async getOverview(userId: string, query: OverviewQueryDto, profileMonthStartDay = 1): Promise<StatisticsOverviewDto> {
    const range = this.parseRange(query.from, query.to, 'from', 'to');
    if (!query.compareFrom !== !query.compareTo) {
      throw new BadRequestException('Send both compareFrom and compareTo, or neither');
    }
    const compare = query.compareFrom ? this.parseRange(query.compareFrom, query.compareTo!, 'compareFrom', 'compareTo') : null;

    const timeZone = query.timeZone ?? 'UTC';
    if (!isValidTimeZone(timeZone)) {
      throw new BadRequestException('timeZone must be a valid IANA time zone');
    }

    // Only groups days into months: days themselves always start at the local midnight
    const monthStartDay = query.groupBy === 'month' ? (query.monthStartDay ?? profileMonthStartDay) : 1;
    const { accountIds, currency } = await this.resolveAccounts(userId, query);

    // One snapshot for all the queries: a transaction saved in between would break the balance equation
    const [accounts, totals, seriesRows, categoryRows, accountTotals] = await this.prisma.$transaction(
      [
        this.prisma.$queryRaw<AccountRow[]>`
          SELECT "id", "name", "isActive", "balance" FROM "accounts" WHERE "id" = ANY(${accountIds}::text[])`,
        this.prisma.$queryRaw<TotalsRow[]>(this.totalsSql(accountIds, range, compare)),
        this.prisma.$queryRaw<SeriesRow[]>(this.seriesSql(accountIds, range, query.groupBy, timeZone, monthStartDay)),
        this.prisma.$queryRaw<CategoryRow[]>(this.categoriesSql(accountIds, range, compare)),
        this.prisma.$queryRaw<AccountTotalsRow[]>(this.accountTotalsSql(query.accountId ? [] : accountIds, range)),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    const balance = accounts.reduce((sum, account) => sum.add(account.balance), ZERO);
    const current = this.summarize(
      balance,
      totals.map((row) => ({ kind: row.kind, amount: row.amount, count: row.count, after: row.after })),
    );
    const previous = compare
      ? this.summarize(
          balance,
          totals.map((row) => ({ kind: row.kind, amount: row.previousAmount, count: row.previousCount, after: row.previousAfter })),
        )
      : null;

    return {
      currency,
      summary: this.toSummaryDto(current),
      comparison: previous && {
        summary: this.toSummaryDto(previous),
        changes: {
          income: changeBetween(current.income, previous.income),
          expenses: changeBetween(current.expenses, previous.expenses),
          net: changeBetween(current.net, previous.net),
        },
      },
      series: this.buildSeries(seriesRows, current.openingBalance, range, query.groupBy, timeZone, monthStartDay),
      categories: this.buildCategories(categoryRows, current, compare !== null),
      accounts: query.accountId ? null : this.buildAccounts(accounts, accountTotals),
    };
  }

  private parseRange(from: string, to: string, fromName: string, toName: string): Range {
    const range = { from: new Date(from), to: new Date(to) };
    if (range.from > range.to) {
      throw new BadRequestException(`${fromName} must not be later than ${toName}`);
    }
    if (range.to.getTime() - range.from.getTime() > MAX_RANGE_MS) {
      throw new BadRequestException(`The range between ${fromName} and ${toName} must not exceed 366 days`);
    }
    return range;
  }

  /** Closed accounts are included: their history still counts. Visibility flags are ignored on purpose. */
  private async resolveAccounts(userId: string, query: OverviewQueryDto): Promise<{ accountIds: string[]; currency: string }> {
    if (query.accountId) {
      const account = await this.prisma.account.findFirst({
        where: { id: query.accountId, userId },
        select: { id: true, currency: true },
      });
      if (!account) throw new NotFoundException('Account not found');
      return { accountIds: [account.id], currency: account.currency };
    }

    const currency = query.currency ?? 'EUR';
    const accounts = await this.prisma.account.findMany({ where: { userId, currency }, select: { id: true } });
    return { accountIds: accounts.map((account) => account.id), currency };
  }

  /**
   * Everything that changed the balance of these accounts since `start`, with its signed effect (`delta`).
   * Deleted transactions are out: the ones converted to a transfer are counted by their movement.
   * A transfer between two of the accounts changes nothing and is left out.
   */
  private ledgerSql(accountIds: string[], start: Date): Prisma.Sql {
    return Prisma.sql`
      SELECT "transactionDate" AS "at", "type"::text AS "kind", "amount",
             CASE WHEN "type" = 'INCOME' THEN "amount" ELSE -"amount" END AS "delta"
      FROM "transactions"
      WHERE "accountId" = ANY(${accountIds}::text[]) AND "deletedAt" IS NULL AND "transactionDate" >= ${utc(start)}
      UNION ALL
      SELECT "movementDate",
             CASE WHEN "type" <> 'TRANSFER' THEN "type"::text WHEN "fromHere" THEN 'TRANSFER_OUT' ELSE 'TRANSFER_IN' END,
             "amount",
             CASE WHEN "type" = 'TRANSFER' AND "fromHere" THEN -"amount" ELSE "amount" END
      FROM (
        SELECT "movementDate", "type", "amount",
               "accountId" = ANY(${accountIds}::text[]) AS "fromHere",
               COALESCE("toAccountId" = ANY(${accountIds}::text[]), false) AS "toHere"
        FROM "account_movements"
        WHERE ("accountId" = ANY(${accountIds}::text[]) OR "toAccountId" = ANY(${accountIds}::text[]))
          AND "movementDate" >= ${utc(start)}
      ) AS "m"
      WHERE NOT ("fromHere" AND "toHere")`;
  }

  private totalsSql(accountIds: string[], range: Range, compare: Range | null): Prisma.Sql {
    const start = compare && compare.from < range.from ? compare.from : range.from;
    const inRange = within('at', range);
    const inCompare = compare ? within('at', compare) : Prisma.sql`false`;
    const afterCompare = compare ? Prisma.sql`"at" > ${utc(compare.to)}` : Prisma.sql`false`;

    return Prisma.sql`
      SELECT "kind",
             COALESCE(SUM("amount") FILTER (WHERE ${inRange}), 0) AS "amount",
             (COUNT(*) FILTER (WHERE ${inRange}))::int AS "count",
             COALESCE(SUM("delta") FILTER (WHERE "at" > ${utc(range.to)}), 0) AS "after",
             COALESCE(SUM("amount") FILTER (WHERE ${inCompare}), 0) AS "previousAmount",
             (COUNT(*) FILTER (WHERE ${inCompare}))::int AS "previousCount",
             COALESCE(SUM("delta") FILTER (WHERE ${afterCompare}), 0) AS "previousAfter"
      FROM (${this.ledgerSql(accountIds, start)}) AS "ledger"
      GROUP BY "kind"`;
  }

  /** Each account on its own: a transfer between two of them counts in both, as out of one and into the other. */
  private accountTotalsSql(accountIds: string[], range: Range): Prisma.Sql {
    return Prisma.sql`
      SELECT "accountId", "kind",
             COALESCE(SUM("amount") FILTER (WHERE "at" <= ${utc(range.to)}), 0) AS "amount",
             (COUNT(*) FILTER (WHERE "at" <= ${utc(range.to)}))::int AS "count",
             COALESCE(SUM("delta") FILTER (WHERE "at" > ${utc(range.to)}), 0) AS "after"
      FROM (
        SELECT "accountId", "transactionDate" AS "at", "type"::text AS "kind", "amount",
               CASE WHEN "type" = 'INCOME' THEN "amount" ELSE -"amount" END AS "delta"
        FROM "transactions"
        WHERE "accountId" = ANY(${accountIds}::text[]) AND "deletedAt" IS NULL AND "transactionDate" >= ${utc(range.from)}
        UNION ALL
        SELECT "accountId", "movementDate",
               CASE WHEN "type" = 'TRANSFER' THEN 'TRANSFER_OUT' ELSE "type"::text END,
               "amount",
               CASE WHEN "type" = 'TRANSFER' THEN -"amount" ELSE "amount" END
        FROM "account_movements"
        WHERE "accountId" = ANY(${accountIds}::text[]) AND "movementDate" >= ${utc(range.from)}
        UNION ALL
        SELECT "toAccountId", "movementDate", 'TRANSFER_IN', "amount", "amount"
        FROM "account_movements"
        WHERE "toAccountId" = ANY(${accountIds}::text[]) AND "type" = 'TRANSFER' AND "movementDate" >= ${utc(range.from)}
      ) AS "ledger"
      GROUP BY "accountId", "kind"`;
  }

  private seriesSql(accountIds: string[], range: Range, groupBy: GroupBy, timeZone: string, monthStartDay: number): Prisma.Sql {
    // Dates are UTC in columns without time zone: first say they are UTC, then move them to the local time.
    // In local time a cycle always ends at the local midnight, also across daylight saving changes
    const local = Prisma.sql`(("at" AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}::text)`;
    const period =
      groupBy === 'day'
        ? Prisma.sql`to_char(${local}, 'YYYY-MM-DD')`
        : // Back to the 1st of a month (27 Nov - 26 days = 1 Nov), then the month the cycle ends in (same rule as cycleOf)
          Prisma.sql`to_char(date_trunc('month', ${local} - make_interval(days => ${monthStartDay - 1}::int))
                     + make_interval(months => ${monthStartDay > 1 ? 1 : 0}::int), 'YYYY-MM')`;

    return Prisma.sql`
      SELECT ${period} AS "period",
             COALESCE(SUM("amount") FILTER (WHERE "kind" = 'INCOME'), 0) AS "income",
             COALESCE(SUM("amount") FILTER (WHERE "kind" = 'EXPENSE'), 0) AS "expenses",
             SUM("delta") AS "delta"
      FROM (${this.ledgerSql(accountIds, range.from)}) AS "ledger"
      WHERE "at" <= ${utc(range.to)}
      GROUP BY 1`;
  }

  private categoriesSql(accountIds: string[], range: Range, compare: Range | null): Prisma.Sql {
    const inRange = within('transactionDate', range);
    const inCompare = compare ? within('transactionDate', compare) : Prisma.sql`false`;

    return Prisma.sql`
      SELECT "t".*, "c"."name", "s"."name" AS "subcategoryName"
      FROM (
        SELECT "type"::text AS "type", "categoryId", "subcategoryId",
               COALESCE(SUM("amount") FILTER (WHERE ${inRange}), 0) AS "amount",
               COALESCE(SUM("amount") FILTER (WHERE ${inCompare}), 0) AS "previousAmount"
        FROM "transactions"
        WHERE "accountId" = ANY(${accountIds}::text[]) AND "deletedAt" IS NULL AND ((${inRange}) OR (${inCompare}))
        GROUP BY "type", "categoryId", "subcategoryId"
      ) AS "t"
      LEFT JOIN "categories" AS "c" ON "c"."id" = "t"."categoryId"
      LEFT JOIN "categories" AS "s" ON "s"."id" = "t"."subcategoryId"`;
  }

  /**
   * Goes back from the current balance instead of adding up from the beginning: old accounts may have no OPENING.
   */
  private summarize(balance: Decimal, rows: { kind: LedgerKind; amount: Decimal; count: number; after: Decimal }[]): Summary {
    const row = (kind: LedgerKind) => rows.find((r) => r.kind === kind);
    const amount = (kind: LedgerKind) => new Decimal(row(kind)?.amount ?? 0);

    const income = amount('INCOME');
    const expenses = amount('EXPENSE');
    const net = income.sub(expenses);
    const transfersIn = amount('TRANSFER_IN');
    const transfersOut = amount('TRANSFER_OUT');
    const adjustments = amount('ADJUSTMENT');
    const openings = amount('OPENING');

    const closingBalance = rows.reduce((total, r) => total.sub(r.after), balance);
    const openingBalance = closingBalance.sub(net).sub(transfersIn).add(transfersOut).sub(adjustments).sub(openings);

    return {
      openingBalance,
      closingBalance,
      income,
      expenses,
      net,
      transfersIn,
      transfersOut,
      adjustments,
      openings,
      transactionCount: (row('INCOME')?.count ?? 0) + (row('EXPENSE')?.count ?? 0),
    };
  }

  private toSummaryDto({ transactionCount, ...amounts }: Summary): OverviewSummaryDto {
    return {
      openingBalance: toMoney(amounts.openingBalance),
      closingBalance: toMoney(amounts.closingBalance),
      income: toMoney(amounts.income),
      expenses: toMoney(amounts.expenses),
      net: toMoney(amounts.net),
      transfersIn: toMoney(amounts.transfersIn),
      transfersOut: toMoney(amounts.transfersOut),
      adjustments: toMoney(amounts.adjustments),
      openings: toMoney(amounts.openings),
      transactionCount,
    };
  }

  private buildSeries(
    rows: SeriesRow[],
    openingBalance: Decimal,
    range: Range,
    groupBy: GroupBy,
    timeZone: string,
    monthStartDay: number,
  ): OverviewPeriodDto[] {
    const byPeriod = new Map(rows.map((row) => [row.period, row]));
    const currentPeriod = periodOf(new Date(), groupBy, timeZone, monthStartDay);
    let balance = openingBalance;

    return listPeriods(range.from, range.to, groupBy, timeZone, monthStartDay).map((period) => {
      const row = byPeriod.get(period);
      balance = balance.add(row?.delta ?? 0);
      return {
        period,
        income: toMoney(new Decimal(row?.income ?? 0)),
        expenses: toMoney(new Decimal(row?.expenses ?? 0)),
        // Same format on both sides, so comparing the text compares the dates
        closingBalance: period > currentPeriod ? null : toMoney(balance),
      };
    });
  }

  private buildAccounts(accounts: AccountRow[], totals: AccountTotalsRow[]): OverviewAccountDto[] {
    return accounts
      .map((account) => {
        const rows = totals.filter((row) => row.accountId === account.id);
        const summary = this.summarize(new Decimal(account.balance), rows);
        return {
          account,
          summary,
          change: summary.closingBalance.sub(summary.openingBalance),
          // The CLOSING itself is not activity: it would only add a row of zeros
          active: rows.some((row) => row.kind !== 'CLOSING' && row.count > 0),
        };
      })
      .filter(
        ({ account, summary, active }) =>
          account.isActive || active || !summary.openingBalance.isZero() || !summary.closingBalance.isZero(),
      )
      .sort((a, b) => b.change.comparedTo(a.change) || a.account.name.localeCompare(b.account.name))
      .map(({ account, summary, change }) => {
        const { transactionCount, ...amounts } = this.toSummaryDto(summary);
        return { accountId: account.id, name: account.name, isActive: account.isActive, ...amounts, change: toMoney(change) };
      });
  }

  private buildCategories(rows: CategoryRow[], totals: Summary, hasComparison: boolean): OverviewCategoryDto[] {
    // Grouped by id, never by name: the same name may exist as expense and income
    const groups = new Map<string, CategoryRow[]>();
    for (const row of rows) {
      const key = `${row.type}|${row.categoryId ?? ''}`;
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }

    const comparison = (amount: Decimal, previousAmount: Decimal) => ({
      previousAmount: hasComparison ? toMoney(previousAmount) : null,
      change: hasComparison ? changeBetween(amount, previousAmount) : null,
    });

    return [...groups.values()]
      .map((items) => ({
        items: [...items].sort(byAmount),
        amount: items.reduce((sum, item) => sum.add(item.amount), ZERO),
        previousAmount: items.reduce((sum, item) => sum.add(item.previousAmount), ZERO),
      }))
      .sort(byAmount)
      .map(({ items, amount, previousAmount }) => ({
        type: items[0].type,
        categoryId: items[0].categoryId,
        name: items[0].name,
        amount: toMoney(amount),
        percentage: shareOf(amount, items[0].type === TransactionType.INCOME ? totals.income : totals.expenses),
        ...comparison(amount, previousAmount),
        subcategories: items.map((item) => ({
          subcategoryId: item.subcategoryId,
          name: item.subcategoryName,
          amount: toMoney(item.amount),
          percentage: shareOf(item.amount, amount),
          ...comparison(item.amount, item.previousAmount),
        })),
      }));
  }
}

/** Biggest first; the ones without amount in the period, by their previous amount. */
function byAmount(a: { amount: Decimal; previousAmount: Decimal }, b: { amount: Decimal; previousAmount: Decimal }): number {
  return b.amount.comparedTo(a.amount) || b.previousAmount.comparedTo(a.previousAmount);
}

/** Instant as UTC without time zone, like the date columns (does not depend on the session time zone). */
function utc(date: Date): Prisma.Sql {
  return Prisma.sql`(${date}::timestamptz AT TIME ZONE 'UTC')`;
}

function within(column: 'at' | 'transactionDate', range: Range): Prisma.Sql {
  const name = column === 'at' ? Prisma.sql`"at"` : Prisma.sql`"transactionDate"`;
  return Prisma.sql`${name} BETWEEN ${utc(range.from)} AND ${utc(range.to)}`;
}

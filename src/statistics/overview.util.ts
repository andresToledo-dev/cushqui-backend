import { Decimal } from '@prisma/client/runtime/library';
import { GroupBy } from './dto/overview-query.dto';
import { OverviewChangeDto } from './dto/overview-response.dto';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Rounds only for the response (+ 0 turns -0 into 0). */
export function toMoney(value: Decimal): number {
  return value.toDecimalPlaces(2).toNumber() + 0;
}

/** Share of `part` in `total` with one decimal; 0 when there is no total. */
export function shareOf(part: Decimal, total: Decimal): number {
  return total.isZero() ? 0 : part.div(total).mul(100).toDecimalPlaces(1).toNumber() + 0;
}

export function changeBetween(current: Decimal, previous: Decimal): OverviewChangeDto {
  const difference = current.sub(previous);
  return {
    amount: toMoney(difference),
    percentage: previous.isZero() ? null : difference.div(previous.abs()).mul(100).toDecimalPlaces(1).toNumber() + 0,
  };
}

/**
 * Only named zones: Intl also accepts offsets such as "+02:00", which PostgreSQL reads with the
 * opposite sign (POSIX), so days would be grouped wrong without any error.
 */
export function isValidTimeZone(timeZone: string): boolean {
  if (!/^[A-Za-z]/.test(timeZone)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Month (YYYY-MM) of a local day (YYYY-MM-DD) when months start on `monthStartDay`: each one is named
 * after the month it ends in. With 27, 2026-11-27 → "2026-12" and 2026-11-26 → "2026-11". Same rule as seriesSql.
 */
export function cycleOf(day: string, monthStartDay: number): string {
  const [year, month, dayOfMonth] = day.split('-').map(Number);
  if (monthStartDay === 1 || dayOfMonth < monthStartDay) return day.slice(0, 7);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
}

/** Day (YYYY-MM-DD) or month (YYYY-MM) of an instant in a time zone: same keys as the SQL. */
export function periodOf(date: Date, groupBy: GroupBy, timeZone: string, monthStartDay = 1): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  const day = `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
  return groupBy === 'month' ? cycleOf(day, monthStartDay) : day;
}

/** Every period between two instants, both included, without gaps. */
export function listPeriods(from: Date, to: Date, groupBy: GroupBy, timeZone: string, monthStartDay = 1): string[] {
  const last = periodOf(to, 'day', timeZone);
  const periods: string[] = [];
  // Calendar days as UTC midnights: no daylight saving changes to care about
  for (let day = Date.parse(periodOf(from, 'day', timeZone)); ; day += DAY_MS) {
    const key = new Date(day).toISOString().slice(0, 10);
    if (key > last) return periods;
    const period = groupBy === 'month' ? cycleOf(key, monthStartDay) : key;
    if (periods[periods.length - 1] !== period) periods.push(period);
  }
}

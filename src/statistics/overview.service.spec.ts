import { ValidationPipe } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/library';
import { OverviewQueryDto } from './dto/overview-query.dto';
import { OverviewService } from './overview.service';

describe('OverviewService', () => {
  const mockPrisma = {
    account: { findFirst: jest.fn(), findMany: jest.fn() },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
  };
  const service = new OverviewService(mockPrisma as any);
  const query: OverviewQueryDto = { from: '2026-11-01T00:00:00.000Z', to: '2026-11-03T23:59:59.999Z', groupBy: 'day' };
  const d = (value: number | string) => new Decimal(value);

  /** Rows of the three queries, plus the current balance. */
  const mockRows = (balance: number | string, totals: object[] = [], series: object[] = [], categories: object[] = []) =>
    mockPrisma.$transaction.mockResolvedValue([[{ balance: d(balance) }], totals, series, categories]);
  const total = (kind: string, amount: number, after = 0, previousAmount = 0, previousAfter = 0) => ({
    kind,
    amount: d(amount),
    count: 1,
    after: d(after),
    previousAmount: d(previousAmount),
    previousCount: 1,
    previousAfter: d(previousAfter),
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.account.findMany.mockResolvedValue([{ id: 'acc-1' }]);
    mockRows(0);
  });

  afterEach(() => jest.useRealTimers());

  it.each([
    ['from later than to', { from: '2026-11-04T00:00:00.000Z' }],
    ['only compareFrom', { compareFrom: '2026-10-01T00:00:00.000Z' }],
    ['only compareTo', { compareTo: '2026-10-01T00:00:00.000Z' }],
    ['an unknown time zone', { timeZone: 'Europe/Nowhere' }],
    ['more than 366 days', { from: '2025-11-01T00:00:00.000Z' }],
    ['a comparison over 366 days', { compareFrom: '2024-01-01T00:00:00.000Z', compareTo: '2026-01-01T00:00:00.000Z' }],
  ])('should reject %s', async (_label, change) => {
    await expect(service.getOverview('user-id', { ...query, ...change })).rejects.toMatchObject({ status: 400 });
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('should return 404 for an account of someone else', async () => {
    mockPrisma.account.findFirst.mockResolvedValue(null);
    await expect(service.getOverview('user-id', { ...query, accountId: 'x' })).rejects.toMatchObject({ status: 404 });
    expect(mockPrisma.account.findFirst.mock.calls[0][0].where).toEqual({ id: 'x', userId: 'user-id' });
  });

  it('should use every account of the currency, closed ones included', async () => {
    expect((await service.getOverview('user-id', query)).currency).toBe('EUR');
    expect(mockPrisma.account.findMany.mock.calls[0][0].where).toEqual({ userId: 'user-id', currency: 'EUR' });
  });

  it('should use the currency of the account, not the one of the query', async () => {
    mockPrisma.account.findFirst.mockResolvedValue({ id: 'acc-1', currency: 'USD' });
    expect((await service.getOverview('user-id', { ...query, accountId: 'acc-1', currency: 'EUR' })).currency).toBe('USD');
  });

  it('should go back from the current balance', async () => {
    mockRows(1600, [
      total('INCOME', 300),
      total('EXPENSE', 200, -50),
      total('TRANSFER_IN', 500),
      total('ADJUSTMENT', 50),
    ]);

    const { summary, comparison } = await service.getOverview('user-id', query);

    expect(summary).toEqual({
      openingBalance: 1000,
      closingBalance: 1650,
      income: 300,
      expenses: 200,
      net: 100,
      transfersIn: 500,
      transfersOut: 0,
      adjustments: 50,
      openings: 0,
      transactionCount: 2,
    });
    expect(comparison).toBeNull();
  });

  it('should fill the days without rows and leave the future without balance', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-02T12:00:00Z') });
    mockRows(90, [total('EXPENSE', 10)], [{ period: '2026-11-01', income: d(0), expenses: d(10), delta: d(-10) }]);

    const { series } = await service.getOverview('user-id', query);

    expect(series).toEqual([
      { period: '2026-11-01', income: 0, expenses: 10, closingBalance: 90 },
      { period: '2026-11-02', income: 0, expenses: 0, closingBalance: 90 },
      { period: '2026-11-03', income: 0, expenses: 0, closingBalance: null },
    ]);
  });

  it('should group by id and type, sort by amount and give null changes without comparison', async () => {
    const row = (type: string, categoryId: string | null, subcategoryId: string | null, amount: number) => ({
      type,
      categoryId,
      name: categoryId && 'Otros',
      subcategoryId,
      subcategoryName: subcategoryId,
      amount: d(amount),
      previousAmount: d(0),
    });
    mockRows(0, [total('EXPENSE', 100), total('INCOME', 40)], [], [
      row('EXPENSE', 'c1', null, 10),
      row('EXPENSE', 'c1', 's1', 30),
      row('EXPENSE', null, null, 60),
      row('INCOME', 'c2', null, 40),
    ]);

    const { categories } = await service.getOverview('user-id', query);

    expect(categories.map((c) => [c.type, c.categoryId, c.amount, c.percentage])).toEqual([
      ['EXPENSE', null, 60, 60],
      ['EXPENSE', 'c1', 40, 40],
      ['INCOME', 'c2', 40, 100],
    ]);
    expect(categories[1].subcategories).toEqual([
      { subcategoryId: 's1', name: 's1', amount: 30, percentage: 75, previousAmount: null, change: null },
      { subcategoryId: null, name: null, amount: 10, percentage: 25, previousAmount: null, change: null },
    ]);
  });

  describe('query validation', () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } });
    const validate = (value: object) => pipe.transform(value, { type: 'query', metatype: OverviewQueryDto });

    it('should accept dates with offset', async () => {
      await expect(validate({ ...query, from: '2026-11-01T00:00:00+01:00' })).resolves.toMatchObject({ groupBy: 'day' });
    });

    it.each([
      ['a date without time', { from: '2026-11-01' }],
      ['a date without offset', { from: '2026-11-01T00:00:00' }],
      ['a date that does not exist', { from: '2026-02-30T00:00:00Z' }],
      ['another groupBy', { groupBy: 'week' }],
      ['no groupBy', { groupBy: undefined }],
    ])('should reject %s', async (_label, change) => {
      await expect(validate({ ...query, ...change })).rejects.toMatchObject({ status: 400 });
    });
  });
});

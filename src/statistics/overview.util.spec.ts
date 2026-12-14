import { Decimal } from '@prisma/client/runtime/library';
import { changeBetween, isValidTimeZone, listPeriods, periodOf, shareOf, toMoney } from './overview.util';

describe('overview.util', () => {
  it.each([
    [120, 80, { amount: 40, percentage: 50 }],
    [200, 220, { amount: -20, percentage: -9.1 }],
    [100, -50, { amount: 150, percentage: 300 }],
    [50, 0, { amount: 50, percentage: null }],
    [0, 0, { amount: 0, percentage: null }],
  ])('changeBetween(%d, %d)', (current, previous, expected) => {
    expect(changeBetween(new Decimal(current), new Decimal(previous))).toEqual(expected);
  });

  it('should round to cents and never return -0', () => {
    expect(toMoney(new Decimal('10.005'))).toBe(10.01);
    expect(toMoney(new Decimal('-0.001'))).toBe(0);
  });

  it('should return a share of 0 when the total is 0', () => {
    expect(shareOf(new Decimal(0), new Decimal(0))).toBe(0);
    expect(shareOf(new Decimal(70), new Decimal(120))).toBe(58.3);
  });

  it.each([
    ['Europe/Lisbon', true],
    ['UTC', true],
    ['Europe/Nowhere', false],
    ['+02:00', false],
    ['', false],
  ])('isValidTimeZone(%s) is %s', (timeZone, expected) => {
    expect(isValidTimeZone(timeZone)).toBe(expected);
  });

  it('should use the local day and month', () => {
    const date = new Date('2026-11-30T23:30:00Z');
    expect(periodOf(date, 'day', 'UTC')).toBe('2026-11-30');
    expect(periodOf(date, 'day', 'Europe/Madrid')).toBe('2026-12-01');
    expect(periodOf(date, 'month', 'Europe/Madrid')).toBe('2026-12');
  });

  it('should list every local day once across a daylight saving change', () => {
    // Local midnight of Oct 24 to the end of Oct 26 in Madrid: Oct 25 2026 has 25 hours
    const days = listPeriods(new Date('2026-10-23T22:00:00Z'), new Date('2026-10-26T22:59:59.999Z'), 'day', 'Europe/Madrid');
    expect(days).toEqual(['2026-10-24', '2026-10-25', '2026-10-26']);
  });

  it('should list the months of a year', () => {
    const months = listPeriods(new Date('2026-01-31T00:00:00Z'), new Date('2026-12-31T23:59:59.999Z'), 'month', 'UTC');
    expect(months).toHaveLength(12);
    expect(months[1]).toBe('2026-02');
  });
});

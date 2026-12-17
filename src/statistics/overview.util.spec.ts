import { Decimal } from '@prisma/client/runtime/library';
import { changeBetween, cycleOf, isValidTimeZone, listPeriods, periodOf, shareOf, toMoney } from './overview.util';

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

  describe('months that start on another day', () => {
    it.each([
      ['2026-11-26', 27, '2026-11'],
      ['2026-11-27', 27, '2026-12'],
      ['2026-12-27', 27, '2027-01'],
      ['2026-02-28', 27, '2026-03'],
      ['2026-03-26', 27, '2026-03'],
      ['2026-11-30', 1, '2026-11'],
      ['2026-12-01', 28, '2026-12'],
    ])('cycleOf(%s, %d) is %s', (day, monthStartDay, expected) => {
      expect(cycleOf(day, monthStartDay)).toBe(expected);
    });

    it('should name the cycle by the local day, not the UTC one', () => {
      // 00:30 on Apr 27 in Lisbon (summer time) is still Apr 26 in UTC
      expect(periodOf(new Date('2026-04-26T23:30:00Z'), 'month', 'Europe/Lisbon', 27)).toBe('2026-05');
      expect(periodOf(new Date('2026-04-26T23:30:00Z'), 'month', 'UTC', 27)).toBe('2026-04');
    });

    it('should list the 12 cycles of a year', () => {
      const cycles = listPeriods(new Date('2025-12-27T00:00:00Z'), new Date('2026-12-26T23:59:59.999Z'), 'month', 'Europe/Lisbon', 27);
      expect(cycles).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map((month) => `2026-${month}`));
    });
  });
});

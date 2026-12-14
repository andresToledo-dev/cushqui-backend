import { MovementType } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { CLOSED_BALANCE_NOTE, settleClosedAccount } from './closed-balance.util';

describe('settleClosedAccount', () => {
  const closedAt = new Date('2026-10-20T10:00:00.000Z');
  const account = (balance: string) => ({
    id: 'account-1',
    userId: 'user-1',
    currency: 'EUR',
    balance: new Decimal(balance),
    updatedAt: closedAt,
  });

  /** Keeps one account and its movements, applying the `where` of updateMany like the database would. */
  const fakeDb = (stored: { balance: Decimal; isActive: boolean }) => {
    const movements: any[] = [];
    const tx = {
      account: {
        updateMany: jest.fn(async ({ where, data }: any) => {
          if (stored.isActive !== where.isActive || !stored.balance.equals(where.balance)) return { count: 0 };
          Object.assign(stored, data);
          return { count: 1 };
        }),
      },
      accountMovement: { create: jest.fn(async ({ data }: any) => movements.push(data)) },
    };
    return { tx, stored, movements };
  };

  it.each([
    ['120.5', '-120.5'],
    ['-30.1234', '30.1234'],
  ])('should leave a balance of %s at 0 with an ADJUSTMENT of %s', async (balance, amount) => {
    const { tx, stored, movements } = fakeDb({ balance: new Decimal(balance), isActive: false });

    expect(await settleClosedAccount(tx, account(balance), closedAt)).toBe(true);

    expect(stored).toMatchObject({ isActive: false, updatedAt: closedAt });
    expect(stored.balance.toString()).toBe('0');
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({
      userId: 'user-1',
      accountId: 'account-1',
      type: MovementType.ADJUSTMENT,
      currency: 'EUR',
      note: CLOSED_BALANCE_NOTE,
      movementDate: closedAt,
    });
    expect(movements[0].amount.toString()).toBe(amount);
    expect(movements[0].balanceBefore.toString()).toBe(balance);
    expect(movements[0].balanceAfter.toString()).toBe('0');
  });

  it('should not record a second adjustment when it runs twice with the same data', async () => {
    const { tx, movements } = fakeDb({ balance: new Decimal(50), isActive: false });

    expect(await settleClosedAccount(tx, account('50'), closedAt)).toBe(true);
    expect(await settleClosedAccount(tx, account('50'), closedAt)).toBe(false);

    expect(movements).toHaveLength(1);
  });

  it('should write nothing for an active account, a changed balance or a balance of 0', async () => {
    const active = fakeDb({ balance: new Decimal(50), isActive: true });
    const changed = fakeDb({ balance: new Decimal(60), isActive: false });
    const zero = fakeDb({ balance: new Decimal(0), isActive: false });

    expect(await settleClosedAccount(active.tx, account('50'), closedAt)).toBe(false);
    expect(await settleClosedAccount(changed.tx, account('50'), closedAt)).toBe(false);
    expect(await settleClosedAccount(zero.tx, account('0'), closedAt)).toBe(false);

    expect([...active.movements, ...changed.movements, ...zero.movements]).toHaveLength(0);
  });
});

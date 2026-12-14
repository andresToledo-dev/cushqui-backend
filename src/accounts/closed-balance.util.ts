import { MovementType } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { recordMovement } from '../movements/movement.util';

export const CLOSED_BALANCE_NOTE = 'Cierre con saldo pendiente';

export interface ClosedAccount {
  id: string;
  userId: string;
  currency: string;
  balance: Decimal;
  updatedAt: Date;
}

/**
 * Leaves at 0 an account closed before that was required, recording the difference as an ADJUSTMENT dated
 * `closedAt`. Must run inside a $transaction. Returns false, writing nothing, if the account is no longer
 * closed with that same balance: running it again never records a second adjustment.
 */
export async function settleClosedAccount(tx: any, account: ClosedAccount, closedAt: Date): Promise<boolean> {
  if (account.balance.isZero()) return false;

  const { count } = await tx.account.updateMany({
    where: { id: account.id, isActive: false, balance: account.balance },
    // updatedAt is kept: without a CLOSING it is the only trace of when the account was closed
    data: { balance: new Decimal(0), updatedAt: account.updatedAt },
  });
  if (count === 0) return false;

  await recordMovement(tx, {
    userId: account.userId,
    type: MovementType.ADJUSTMENT,
    accountId: account.id,
    amount: account.balance.neg(),
    balanceBefore: account.balance,
    balanceAfter: new Decimal(0),
    currency: account.currency,
    note: CLOSED_BALANCE_NOTE,
    movementDate: closedAt,
  });
  return true;
}

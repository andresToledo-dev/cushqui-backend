/**
 * Accounts closed before a balance of 0 was required: lists them and leaves them at 0 with an ADJUSTMENT.
 *
 *   npm run accounts:settle:dev            → dry run in the dev DB (read only transaction)
 *   npm run accounts:settle:dev:execute    → writes in the dev DB (after saving a JSON backup)
 *   npm run accounts:settle:prod           → dry run in the PROD DB (.env.production)
 *   npm run accounts:settle:prod:execute   → writes in the PROD DB
 *
 * The adjustment is dated at the CLOSING of the account, or at its updatedAt if it has none.
 * One $transaction per account; it can run again safely, settled accounts are no longer selected.
 * Without --prod it refuses to run if DATABASE_URL contains PROD_DB_REF; with --prod it requires it.
 */
import { MovementType, Prisma, PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';
import { settleClosedAccount } from '../src/accounts/closed-balance.util';

const args = process.argv.slice(2);
const PROD = args.includes('--prod');
const execute = args.includes('--execute');
const target = PROD ? 'PRODUCCIÓN' : 'dev';

dotenv.config({ path: path.join(__dirname, '..', PROD ? '.env.production' : '.env'), override: true });
// The prod reference may be set only in .env: the target is always checked against it
const localEnv = path.join(__dirname, '..', '.env');
const prodRef = process.env.PROD_DB_REF || (fs.existsSync(localEnv) ? dotenv.parse(fs.readFileSync(localEnv)).PROD_DB_REF : undefined);

function fail(message: string): never {
  console.error(`❌ ${message}`);
  process.exit(1);
}

function checkTarget() {
  const unknown = args.filter((a) => !['--prod', '--execute'].includes(a));
  if (unknown.length > 0) fail(`Opciones desconocidas: ${unknown.join(' ')}`);

  const envFile = PROD ? '.env.production' : '.env';
  const databaseUrl = process.env.DATABASE_URL || fail(`DATABASE_URL no está definido en ${envFile}`);
  if (!prodRef) fail('PROD_DB_REF no está definido: sin él no se puede comprobar a qué BD se conecta');
  const isProd = databaseUrl.includes(prodRef);
  if (PROD && !isProd) fail(`--prod pero DATABASE_URL de ${envFile} no apunta a producción`);
  if (!PROD && isProd) fail(`DATABASE_URL de ${envFile} apunta a producción: usa los comandos :prod`);
}

/** Runs in a READ ONLY transaction: PostgreSQL itself rejects any write. */
function findPending(prisma: PrismaClient) {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const accounts = await tx.account.findMany({
        where: { isActive: false, balance: { not: 0 } },
        include: {
          user: { select: { email: true } },
          movements: { where: { type: MovementType.CLOSING }, orderBy: { movementDate: 'desc' }, take: 1 },
        },
        orderBy: [{ userId: 'asc' }, { updatedAt: 'asc' }],
      });

      const pending = [];
      for (const { movements, user, ...account } of accounts) {
        const closedAt = movements[0]?.movementDate ?? account.updatedAt;
        // Anything dated after the adjustment: the balance would not stay at 0 from that day on
        const laterTransactions = await tx.transaction.count({
          where: { accountId: account.id, deletedAt: null, transactionDate: { gt: closedAt } },
        });
        const laterMovements = await tx.accountMovement.count({
          where: { OR: [{ accountId: account.id }, { toAccountId: account.id }], movementDate: { gt: closedAt } },
        });
        pending.push({ account, email: user.email, closedAt, hasClosing: movements.length > 0, later: laterTransactions + laterMovements });
      }
      return pending;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 10_000, timeout: 60_000 },
  );
}

async function main() {
  checkTarget();

  // Explicit URL: the Prisma client may have loaded .env on import, before .env.production
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  try {
    const pending = await findPending(prisma);

    console.log(`Cuentas cerradas con saldo en ${target}: ${pending.length}`);
    if (pending.length === 0) {
      console.log('✅ Nada que ajustar');
      return;
    }
    console.table(
      pending.map(({ account, email, closedAt, hasClosing, later }) => ({
        usuario: email,
        cuenta: account.name,
        id: account.id,
        saldo: `${account.balance} ${account.currency}`,
        ajuste: account.balance.neg().toString(),
        fecha: closedAt.toISOString(),
        origen: hasClosing ? 'CLOSING' : 'updatedAt',
        posteriores: later,
      })),
    );

    if (!execute) {
      console.log(`Simulación: no se ha escrito nada. Para aplicarlo: npm run accounts:settle:${PROD ? 'prod' : 'dev'}:execute`);
      return;
    }

    // scripts/imports/ is git-ignored
    const backupDir = path.join(__dirname, 'imports');
    fs.mkdirSync(backupDir, { recursive: true });
    const backupFile = path.join(
      backupDir,
      `settle-closed-backup-${PROD ? 'prod' : 'dev'}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
    );
    fs.writeFileSync(backupFile, JSON.stringify(pending, null, 2));
    console.log(`Copia de seguridad: ${backupFile}`);

    let settled = 0;
    for (const { account, closedAt } of pending) {
      const done = await prisma.$transaction((tx) => settleClosedAccount(tx, account, closedAt), { maxWait: 10_000, timeout: 20_000 });
      if (done) settled++;
      else console.log(`⚠️  ${account.name} (${account.id}) cambió mientras tanto: sin ajustar`);
    }
    console.log(`✅ Ajustadas en ${target}: ${settled} de ${pending.length}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

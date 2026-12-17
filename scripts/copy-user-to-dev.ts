/**
 * Replaces the data of a DEV user with the data of a PROD user. Production is only read.
 *
 *   npm run db:copy-user <prod email> <dev email>           → dry run: shows what would change
 *   npm run db:copy-user:execute <prod email> <dev email>   → does it (after saving a JSON backup)
 *
 * Copies accounts, categories, transactions (deleted ones too), movements and import events.
 * The dev user keeps its login, role and integrations, which are linked again by account name.
 * Production integrations are not copied: their tokens would also work in dev.
 * Everything is written in one $transaction, and checked before it is committed.
 */
import { Prisma, PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import { databaseUrl, fail, fileStamp } from './db-targets';

const args = process.argv.slice(2);
const execute = args.includes('--execute');
const [prodEmail, devEmail, ...rest] = args.filter((a) => !a.startsWith('--')).map((a) => a.trim().toLowerCase());

const BATCH = 1000;
const TX_OPTIONS = { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 10_000, timeout: 180_000 };

type UserData = Awaited<ReturnType<typeof readUser>>;

async function readUser(tx: Prisma.TransactionClient, email: string, where: string) {
  const user = await tx.user.findUnique({ where: { email }, select: { id: true, email: true } });
  if (!user) return fail(`El usuario ${email} no existe en ${where}`);
  const byUser = { where: { userId: user.id } };
  return {
    user,
    accounts: await tx.account.findMany(byUser),
    categories: await tx.category.findMany(byUser),
    movements: await tx.accountMovement.findMany(byUser),
    transactions: await tx.transaction.findMany(byUser),
    importEvents: await tx.importEvent.findMany(byUser),
  };
}

/** PostgreSQL itself rejects any write in this transaction. */
function readOnly<T>(prisma: PrismaClient, read: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    return read(tx);
  }, TX_OPTIONS);
}

const TABLES = ['accounts', 'categories', 'movements', 'transactions', 'importEvents'] as const;
const counts = (data: UserData) => Object.fromEntries(TABLES.map((table) => [table, data[table].length]));
const balances = (data: UserData) =>
  data.accounts
    .map((a) => `${a.id} ${a.balance}`)
    .sort()
    .join();

async function insert<T>(rows: T[], createMany: (data: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += BATCH) await createMany(rows.slice(i, i + BATCH));
}

async function replace(tx: Prisma.TransactionClient, source: UserData, target: UserData) {
  const userId = target.user.id;
  const integrations = await tx.integration.findMany({ where: { userId }, include: { account: { select: { name: true } } } });

  const byUser = { where: { userId } };
  await tx.importEvent.deleteMany(byUser);
  await tx.transaction.deleteMany(byUser);
  await tx.accountMovement.deleteMany(byUser);
  await tx.account.deleteMany(byUser);
  await tx.category.deleteMany(byUser);

  // Same ids as in production: easier to compare. If one already exists in dev everything is rolled back
  const own = <T extends { userId: string }>(rows: T[]) => rows.map((row) => ({ ...row, userId }));
  await insert(own(source.accounts), (data) => tx.account.createMany({ data }));
  await insert(own(source.categories.filter((c) => !c.parentId)), (data) => tx.category.createMany({ data }));
  await insert(own(source.categories.filter((c) => c.parentId)), (data) => tx.category.createMany({ data }));
  await insert(own(source.movements), (data) => tx.accountMovement.createMany({ data }));
  await insert(own(source.transactions), (data) => tx.transaction.createMany({ data }));
  await insert(
    own(source.importEvents).map((event) => ({ ...event, integrationId: null })),
    (data) => tx.importEvent.createMany({ data }),
  );

  const unlinked: string[] = [];
  for (const { id, name, account } of integrations) {
    if (!account) continue;
    const matches = source.accounts.filter((a) => a.isActive && a.name.toLowerCase() === account.name.toLowerCase());
    if (matches.length === 1) await tx.integration.update({ where: { id }, data: { accountId: matches[0].id } });
    else unlinked.push(`${name} (${account.name})`);
  }

  const copied = await readUser(tx, target.user.email, 'dev');
  if (JSON.stringify(counts(copied)) !== JSON.stringify(counts(source)) || balances(copied) !== balances(source)) {
    throw new Error('Lo copiado no coincide con producción: se deshace todo');
  }
  return unlinked;
}

async function main() {
  if (!prodEmail || !devEmail || rest.length > 0) fail('Uso: npm run db:copy-user <email en prod> <email en dev>');

  const prod = new PrismaClient({ datasources: { db: { url: databaseUrl('prod') } } });
  const dev = new PrismaClient({ datasources: { db: { url: databaseUrl('dev') } } });
  try {
    const source = await readOnly(prod, (tx) => readUser(tx, prodEmail, 'producción'));
    const target = await readOnly(dev, (tx) => readUser(tx, devEmail, 'dev'));

    console.log(`Origen:  ${prodEmail} en PRODUCCIÓN (solo lectura)`);
    console.log(`Destino: ${devEmail} en dev (sus datos actuales se borran)`);
    const [before, after] = [counts(target), counts(source)];
    console.table(Object.fromEntries(TABLES.map((table) => [table, { 'se borran en dev': before[table], 'se copian de prod': after[table] }])));

    if (!execute) {
      console.log(`Simulación: no se ha escrito nada. Para aplicarlo: npm run db:copy-user:execute ${prodEmail} ${devEmail}`);
      return;
    }

    const dir = path.join(__dirname, 'imports');
    fs.mkdirSync(dir, { recursive: true });
    const backup = path.join(dir, `copy-user-backup-dev-${fileStamp()}.json`);
    fs.writeFileSync(backup, JSON.stringify(target));
    console.log(`Copia de los datos anteriores de dev: ${backup}`);

    const unlinked = await dev.$transaction((tx) => replace(tx, source, target), TX_OPTIONS);
    console.log(`✅ Datos copiados y comprobados. ${devEmail} conserva su contraseña, su rol y sus integraciones`);
    if (unlinked.length > 0) console.log(`⚠️  Integraciones sin cuenta (no hay una con el mismo nombre): ${unlinked.join(', ')}`);
  } finally {
    await Promise.all([prod.$disconnect(), dev.$disconnect()]);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

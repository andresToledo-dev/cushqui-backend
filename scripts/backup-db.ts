/**
 * Full backup of a database in one file (structure and data), with pg_dump. Only reads.
 *
 *   npm run db:backup:prod [folder]   → cushqui-prod-<date>.dump
 *   npm run db:backup:dev [folder]    → cushqui-dev-<date>.dump
 *
 * Without folder it goes to scripts/imports/ (git-ignored). The file holds personal data: keep it private.
 * Needs the PostgreSQL 17 command line tools, in the PATH, in Program Files or in the folder PG_BIN.
 * To restore it in an empty PostgreSQL 17 database: see DEPLOY.md.
 */
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { databaseUrl, fail, fileStamp, Target } from './db-targets';

const SERVER_MAJOR = 17;
const TABLES = ['_prisma_migrations', 'account_movements', 'accounts', 'categories', 'import_events', 'integrations', 'invitations', 'transactions', 'users'];

const [targetArg, folder] = process.argv.slice(2);

/** Folder with pg_dump ('' = PATH). An older pg_dump refuses to read a newer server. */
function findPgBin(): string {
  const installed = 'C:\\Program Files\\PostgreSQL';
  const versions = fs.existsSync(installed) ? fs.readdirSync(installed).sort((a, b) => Number(b) - Number(a)) : [];
  const candidates = [process.env.PG_BIN, '', ...versions.map((version) => path.join(installed, version, 'bin'))];
  for (const bin of candidates) {
    if (bin === undefined) continue;
    const { stdout } = spawnSync(path.join(bin, 'pg_dump'), ['--version'], { encoding: 'utf8' });
    if (Number(stdout?.match(/(\d+)\./)?.[1] ?? 0) >= SERVER_MAJOR) return bin;
  }
  return fail(
    `No encuentro pg_dump ${SERVER_MAJOR} o posterior. Instala PostgreSQL ${SERVER_MAJOR} marcando solo "Command Line Tools": https://www.postgresql.org/download/windows/`,
  );
}

function main() {
  if (targetArg !== 'dev' && targetArg !== 'prod') fail('Uso: npm run db:backup:prod [carpeta] | npm run db:backup:dev [carpeta]');
  const target: Target = targetArg;
  const dir = folder ? path.resolve(folder) : path.join(__dirname, 'imports');
  if (folder && !fs.existsSync(dir)) fail(`No existe la carpeta ${dir}`);
  fs.mkdirSync(dir, { recursive: true });

  // Session connections only (port 5432): pg_dump does not work through the transaction pooler of prod
  const url = new URL(databaseUrl(target, target === 'prod' ? 'DIRECT_URL' : 'DATABASE_URL'));
  const bin = findPgBin();
  // In the environment and not as arguments: other processes can read the command line
  const env = {
    ...process.env,
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: url.pathname.slice(1),
    PGSSLMODE: 'require',
  };

  const file = path.join(dir, `cushqui-${target}-${fileStamp()}.dump`);
  const partial = `${file}.partial`;
  console.log(`Copiando ${target === 'prod' ? 'PRODUCCIÓN' : 'dev'}…`);
  const dump = spawnSync(path.join(bin, 'pg_dump'), ['--schema=public', '--no-owner', '--no-privileges', '--format=custom', `--file=${partial}`], {
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  if (dump.status !== 0) {
    fs.rmSync(partial, { force: true });
    fail('pg_dump ha fallado: no se ha guardado ninguna copia');
  }

  const list = spawnSync(path.join(bin, 'pg_restore'), ['--list', partial], { encoding: 'utf8' });
  const missing = TABLES.filter((table) => !list.stdout?.includes(`TABLE DATA public ${table} `));
  if (list.status !== 0 || missing.length > 0) {
    fs.rmSync(partial, { force: true });
    fail(`La copia está incompleta${missing.length ? ` (faltan: ${missing.join(', ')})` : ''}: se ha descartado`);
  }

  fs.renameSync(partial, file);
  console.log(`✅ ${file} (${Math.round(fs.statSync(file).size / 1024)} KB, ${TABLES.length} tablas)`);
  console.log('   Contiene datos personales: guárdalo en un sitio privado.');
}

main();

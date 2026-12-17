import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';

export type Target = 'dev' | 'prod';

export function fail(message: string): never {
  console.error(`❌ ${message}`);
  process.exit(1);
}

function readEnv(file: string): Record<string, string> {
  const fullPath = path.join(__dirname, '..', file);
  return fs.existsSync(fullPath) ? dotenv.parse(fs.readFileSync(fullPath)) : fail(`No existe ${file}`);
}

/**
 * DATABASE_URL (or DIRECT_URL) of a target, read from its own file without touching process.env.
 * Stops unless the URL really belongs to that target: prod must contain PROD_DB_REF and dev must not.
 */
export function databaseUrl(target: Target, key: 'DATABASE_URL' | 'DIRECT_URL' = 'DATABASE_URL'): string {
  const file = target === 'prod' ? '.env.production' : '.env';
  const url = readEnv(file)[key] || fail(`${key} no está definido en ${file}`);
  const prodRef = readEnv('.env').PROD_DB_REF || fail('PROD_DB_REF no está definido en .env: sin él no se puede comprobar a qué BD se conecta');
  const isProd = url.includes(prodRef);
  if (target === 'prod' && !isProd) fail(`${key} de ${file} no apunta a producción`);
  if (target === 'dev' && isProd) fail(`${key} de ${file} apunta a producción`);
  return url;
}

/** Local date and time for file names: 2026-12-17_21-30-05. */
export function fileStamp(date = new Date()): string {
  const two = (value: number) => String(value).padStart(2, '0');
  const day = [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join('-');
  return `${day}_${[date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join('-')}`;
}

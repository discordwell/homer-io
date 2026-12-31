import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

export const MIGRATIONS = resolve(import.meta.dirname, '../../../drizzle');
const server = process.env.DATABASE_URL || 'postgresql://homer:homer@localhost:5432/homer';

/** For tests that need a real Postgres: a new database with all tables, or null where no server answers. */
export async function scratchDatabase(name: string): Promise<{ url: string; drop: () => Promise<void> } | null> {
  const admin = postgres(server, { max: 1, connect_timeout: 3, onnotice: () => {} });
  if (!await admin`select 1`.then(() => true, () => false)) return null;
  const database = `homer_test_${name}_${process.pid}`;
  await admin.unsafe(`create database ${database}`);
  const url = new URL(server);
  url.pathname = `/${database}`;
  const client = postgres(url.href, { max: 1, onnotice: () => {} });
  await migrate(drizzle(client), { migrationsFolder: MIGRATIONS }).finally(() => client.end());
  return {
    url: url.href,
    drop: async () => { await admin.unsafe(`drop database ${database} with (force)`); await admin.end(); },
  };
}

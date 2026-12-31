import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { is } from 'drizzle-orm';
import { PgTable, getTableConfig } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import * as schema from './schema/index.js';

/**
 * An empty database could not be made from the committed files: the first tables
 * came from `drizzle-kit push`, and the journal lacked the last two files.
 */
const folder = resolve(__dirname, '../../../drizzle');
const server = process.env.DATABASE_URL || 'postgresql://homer:homer@localhost:5432/homer';

const admin = postgres(server, { max: 1, connect_timeout: 3, onnotice: () => {} });
const reachable = await admin`select 1`.then(() => true, () => false);

describe('migrations', () => {
  it('the journal lists every file, in order', () => {
    const { entries } = JSON.parse(readFileSync(`${folder}/meta/_journal.json`, 'utf8')) as { entries: { tag: string; when: number }[] };
    const files = readdirSync(folder).filter((f) => f.endsWith('.sql')).map((f) => f.slice(0, -4)).sort();
    expect(entries.map((e) => e.tag)).toEqual(files);
    // The migrator skips a file whose time is not later than the last one it ran.
    expect(entries.map((e) => e.when)).toEqual(entries.map((e) => e.when).sort((a, b) => a - b));
  });

  it.skipIf(!reachable)('make an empty database that has every table and column of the schema', async () => {
    const name = `homer_migrations_${process.pid}`;
    await admin.unsafe(`create database ${name}`);
    const url = new URL(server);
    url.pathname = `/${name}`;
    const client = postgres(url.href, { max: 1, onnotice: () => {} });
    try {
      await migrate(drizzle(client), { migrationsFolder: folder });
      const rows = await client`select table_name || '.' || column_name as name from information_schema.columns where table_schema = 'public'`;
      const made = new Set(rows.map((r) => r.name as string));
      const wanted = Object.values(schema).filter((t) => is(t, PgTable)).flatMap((t) => {
        const table = getTableConfig(t as PgTable);
        return table.columns.map((c) => `${table.name}.${c.name}`);
      });
      expect(wanted.length).toBeGreaterThan(100);
      expect(wanted.filter((c) => !made.has(c))).toEqual([]);
    } finally {
      await client.end();
      await admin.unsafe(`drop database ${name}`);
      await admin.end();
    }
  }, 30_000);
});

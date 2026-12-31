import { readdirSync, readFileSync } from 'node:fs';
import { is } from 'drizzle-orm';
import { PgTable, getTableConfig } from 'drizzle-orm/pg-core';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { MIGRATIONS, scratchDatabase } from './scratch.js';
import * as schema from './schema/index.js';

/**
 * An empty database could not be made from the committed files: the first tables
 * came from `drizzle-kit push`, and the journal lacked the last two files.
 */
const scratch = await scratchDatabase('migrations');
afterAll(() => scratch?.drop());

describe('migrations', () => {
  it('the journal lists every file, in order', () => {
    const { entries } = JSON.parse(readFileSync(`${MIGRATIONS}/meta/_journal.json`, 'utf8')) as { entries: { tag: string; when: number }[] };
    const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).map((f) => f.slice(0, -4)).sort();
    expect(entries.map((e) => e.tag)).toEqual(files);
    // The migrator skips a file whose time is not later than the last one it ran.
    expect(entries.map((e) => e.when)).toEqual(entries.map((e) => e.when).sort((a, b) => a - b));
  });

  it.skipIf(!scratch)('make an empty database that has every table and column of the schema', async () => {
    const client = postgres(scratch!.url, { max: 1 });
    const rows = await client`select table_name || '.' || column_name as name from information_schema.columns where table_schema = 'public'`;
    await client.end();
    const made = new Set(rows.map((r) => r.name as string));
    const wanted = Object.values(schema).filter((t) => is(t, PgTable)).flatMap((t) => {
      const table = getTableConfig(t as PgTable);
      return table.columns.map((c) => `${table.name}.${c.name}`);
    });
    expect(wanted.length).toBeGreaterThan(100);
    expect(wanted.filter((c) => !made.has(c))).toEqual([]);
  });
});

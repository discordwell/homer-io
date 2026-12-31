import { PgDialect } from 'drizzle-orm/pg-core';
import { expect, it } from 'vitest';
import { stopSequenceOf } from './stop-sequence.js';

// Without the cast Postgres takes the numbers for text and refuses them: no route with orders could be saved.
it('gives Postgres whole numbers, in the order of the list', () => {
  const { sql, params } = new PgDialect().sqlToQuery(stopSequenceOf(['b', 'a'], 3));
  expect(sql).toMatch(/END\)::int$/);
  expect(params).toEqual(['b', 4, 'a', 5]);
});

import { sql, type SQL } from 'drizzle-orm';
import { orders } from './db/schema/orders.js';

/**
 * Each of these orders gets its place in the route, in one statement. The cast
 * matters: a CASE over parameters is text to Postgres, and it refuses text for
 * a number.
 */
export function stopSequenceOf(orderIds: string[], after = 0): SQL {
  const cases = orderIds.map((id, i) => sql`WHEN ${id} THEN ${after + i + 1}`);
  return sql`(CASE ${orders.id} ${sql.join(cases, sql` `)} END)::int`;
}

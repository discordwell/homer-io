import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { scratchDatabase } from '../scratch.js';
import { drivers, freeColor } from './drivers.js';
import { tenants } from './tenants.js';

const scratch = await scratchDatabase('driver_color');
afterAll(() => scratch?.drop());

/** Marking one driver sick gave the others new colors: a van's color was its place in the list. */
describe.skipIf(!scratch)('the color of a driver', () => {
  it('is another one than the others have, and stays when somebody leaves', async () => {
    const client = postgres(scratch!.url, { max: 1 });
    const db = drizzle(client);
    const [{ tenantId }] = await db.insert(tenants).values({ name: 'Shop', slug: 'shop' }).returning({ tenantId: tenants.id });
    const add = async (name: string) => (await db.insert(drivers).values({ tenantId, name, color: freeColor(tenantId) }).returning())[0];
    const team = [await add('Zoe'), await add('Ben'), await add('Ada')];
    expect(new Set(team.map((d) => d.color)).size).toBe(3);

    await db.delete(drivers).where(eq(drivers.id, team[1].id));
    const newcomer = await add('Cleo');
    const now = await db.select().from(drivers).where(eq(drivers.tenantId, tenantId));
    for (const d of [team[0], team[2]]) expect(now.find((x) => x.id === d.id)?.color).toBe(d.color);
    expect(new Set(now.map((d) => d.color)).size).toBe(3);
    expect(newcomer.color).toBe(team[1].color);
    await client.end();
  });
});

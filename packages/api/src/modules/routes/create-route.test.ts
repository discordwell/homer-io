import { afterAll, describe, expect, it } from 'vitest';
import { scratchDatabase } from '../../lib/db/scratch.js';

/** A new route with orders failed every time: Postgres took the stop numbers for text. */
const scratch = await scratchDatabase('create_route');
afterAll(() => scratch?.drop());

describe.skipIf(!scratch)('a new route', () => {
  it('takes its orders in the order given', async () => {
    process.env.DATABASE_URL = scratch!.url;
    const { db } = await import('../../lib/db/index.js');
    const { tenants } = await import('../../lib/db/schema/tenants.js');
    const { orders } = await import('../../lib/db/schema/orders.js');
    const { createRoute, getRoute } = await import('./service.js');

    const [tenant] = await db.insert(tenants).values({ name: 'Shop', slug: 'shop' }).returning();
    const made = await db.insert(orders).values(['Ada', 'Bruno', 'Carmen'].map((recipientName) => ({ tenantId: tenant.id, recipientName, deliveryAddress: {} }))).returning();
    const wanted = [made[2], made[0], made[1]];

    const { id } = await createRoute(tenant.id, { name: 'Morning', orderIds: wanted.map((o) => o.id) });
    const route = await getRoute(tenant.id, id);
    expect(route.orders.map((o) => o.recipientName)).toEqual(['Carmen', 'Ada', 'Bruno']);
  });
});

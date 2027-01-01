import { afterAll, describe, expect, it } from 'vitest';
import { scratchDatabase } from '../../lib/db/scratch.js';

/** Putting orders on a route failed every time: Postgres took the stop numbers for text. */
const scratch = await scratchDatabase('orders_on_route');
afterAll(() => scratch?.drop());

describe.skipIf(!scratch)('orders on a route', () => {
  it('keep the order given, with a new route and added to one', async () => {
    process.env.DATABASE_URL = scratch!.url;
    const { db } = await import('../../lib/db/index.js');
    const { tenants } = await import('../../lib/db/schema/tenants.js');
    const { orders } = await import('../../lib/db/schema/orders.js');
    const { createRoute, getRoute } = await import('./service.js');
    const { batchAssignToRoute } = await import('../orders/service.js');

    const [tenant] = await db.insert(tenants).values({ name: 'Shop', slug: 'shop' }).returning();
    const made = await db.insert(orders).values(['Ada', 'Bruno', 'Carmen', 'Dev', 'Elif'].map((recipientName) => ({ tenantId: tenant.id, recipientName, deliveryAddress: {} }))).returning();
    const wanted = [made[2], made[0], made[1]];

    const { id } = await createRoute(tenant.id, { name: 'Morning', orderIds: wanted.map((o) => o.id) });
    await batchAssignToRoute(tenant.id, [made[4].id, made[3].id], id);
    const route = await getRoute(tenant.id, id);
    expect(route.orders.map((o) => o.recipientName)).toEqual(['Carmen', 'Ada', 'Bruno', 'Elif', 'Dev']);
  }, 30_000);

  it('wait for a plan again when their route is called off, and were lost on it before', async () => {
    const { db } = await import('../../lib/db/index.js');
    const { tenants } = await import('../../lib/db/schema/tenants.js');
    const { orders } = await import('../../lib/db/schema/orders.js');
    const { eq } = await import('drizzle-orm');
    const { createRoute, transitionRouteStatus } = await import('./service.js');

    const [tenant] = await db.insert(tenants).values({ name: 'Shop', slug: 'called-off' }).returning();
    const [done, open] = await db.insert(orders).values(['Ada', 'Bruno'].map((recipientName) => ({ tenantId: tenant.id, recipientName, deliveryAddress: {} }))).returning();
    const { id } = await createRoute(tenant.id, { name: 'Morning', orderIds: [done.id, open.id] });
    await db.update(orders).set({ status: 'delivered' }).where(eq(orders.id, done.id));
    await transitionRouteStatus(tenant.id, id, 'cancelled');

    const now = await db.select({ name: orders.recipientName, status: orders.status, routeId: orders.routeId }).from(orders).where(eq(orders.tenantId, tenant.id)).orderBy(orders.recipientName);
    expect(now).toEqual([{ name: 'Ada', status: 'delivered', routeId: id }, { name: 'Bruno', status: 'received', routeId: null }]);
  }, 30_000);
});

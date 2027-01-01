import { afterAll, describe, expect, it } from 'vitest';
import { scratchDatabase } from '../db/scratch.js';

/** Undo brought back only the first five orders, and those without their place in the round. */
const scratch = await scratchDatabase('undo');
afterAll(() => scratch?.drop());

describe.skipIf(!scratch)('undo', () => {
  it('puts every stop back where it was, except what has been delivered since', async () => {
    process.env.DATABASE_URL = scratch!.url;
    const { eq } = await import('drizzle-orm');
    const { db } = await import('../db/index.js');
    const { orders } = await import('../db/schema/orders.js');
    const { routes } = await import('../db/schema/routes.js');
    const { tenants } = await import('../db/schema/tenants.js');
    const { createRoute } = await import('../../modules/routes/service.js');
    const { keepUndo, remember, takeBack } = await import('./undo.js');

    const [tenant] = await db.insert(tenants).values({ name: 'Shop', slug: 'undo' }).returning();
    const made = await db.insert(orders).values(Array.from({ length: 7 }, (_, i) => ({ tenantId: tenant.id, recipientName: `Customer ${i}`, deliveryAddress: {} }))).returning();
    const ids = made.map((o) => o.id);
    const from = await createRoute(tenant.id, { name: 'Theo', orderIds: ids });
    await db.update(routes).set({ status: 'in_progress' }).where(eq(routes.id, from.id));
    await db.update(orders).set({ status: 'in_transit' }).where(eq(orders.routeId, from.id));

    const input = { orderIds: ids };
    const before = await remember(tenant.id, input);
    const to = await createRoute(tenant.id, { name: 'Jonas', orderIds: [...ids].reverse() });
    const undo = await keepUndo(tenant.id, before, input, 'Jonas takes over');
    await db.update(orders).set({ status: 'delivered' }).where(eq(orders.id, ids[6]));

    expect(await takeBack(tenant.id, undo!.id)).toEqual({ summary: 'Jonas takes over', stays: 1 });
    const now = await db.select({ name: orders.recipientName, status: orders.status, routeId: orders.routeId, n: orders.stopSequence }).from(orders).where(eq(orders.tenantId, tenant.id)).orderBy(orders.recipientName);
    expect(now.slice(0, 6)).toEqual(made.slice(0, 6).map((o, i) => ({ name: o.recipientName, status: 'in_transit', routeId: from.id, n: i + 1 })));
    expect(now[6]).toMatchObject({ status: 'delivered', routeId: to.id });
    expect(await takeBack(tenant.id, undo!.id)).toBeNull();
  }, 30_000);
});

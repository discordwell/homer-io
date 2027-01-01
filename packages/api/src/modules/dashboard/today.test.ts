import { afterAll, describe, expect, it, vi } from 'vitest';
import { scratchDatabase } from '../../lib/db/scratch.js';

const scratch = await scratchDatabase('today');
afterAll(() => scratch?.drop());

vi.mock('../../lib/routing/index.js', () => ({
  getOsrmETAs: async (_route: string, _from: unknown, stops: { orderId: string }[]) => ({ stops: stops.map((s, i) => ({ orderId: s.orderId, etaMinutes: 10 + i * 10 })) }),
}));

/** Every arrival on the first screen was some minutes too early: the time at the door was taken off an estimate that never had it. */
describe.skipIf(!scratch)('the first screen', () => {
  it('says when the van arrives as the street router says it', async () => {
    process.env.DATABASE_URL = scratch!.url;
    const { db } = await import('../../lib/db/index.js');
    const { drivers } = await import('../../lib/db/schema/drivers.js');
    const { orders } = await import('../../lib/db/schema/orders.js');
    const { routes } = await import('../../lib/db/schema/routes.js');
    const { tenants } = await import('../../lib/db/schema/tenants.js');
    const { getToday } = await import('./today.js');

    const [tenant] = await db.insert(tenants).values({ name: 'Shop', slug: 'today' }).returning();
    const here = { deliveryLat: '37.77', deliveryLng: '-122.42' };
    const [driver] = await db.insert(drivers).values({ tenantId: tenant.id, name: 'Theo', color: 0, currentLat: '37.76', currentLng: '-122.41' }).returning();
    const [route] = await db.insert(routes).values({ tenantId: tenant.id, name: 'Morning', driverId: driver.id, status: 'in_progress' }).returning();
    await db.insert(orders).values([1, 2].map((n) => ({ tenantId: tenant.id, recipientName: `Customer ${n}`, deliveryAddress: {}, ...here, serviceDurationMinutes: 5, status: 'in_transit' as const, routeId: route.id, stopSequence: n })));

    const now = Date.parse('2027-01-04T18:00:00Z');
    const { vans } = await getToday(tenant.id, now);
    expect(vans[0].round!.stops.map((s) => (Date.parse(s.arrives!) - now) / 60_000)).toEqual([10, 20]);
  }, 30_000);
});

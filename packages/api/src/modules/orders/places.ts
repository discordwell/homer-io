import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Address } from '@homer-io/shared';
import { db } from '../../lib/db/index.js';
import { orders } from '../../lib/db/schema/orders.js';
import { findPlace } from '../../lib/find-place.js';
import { broadcastToTenant } from '../../lib/ws/index.js';
import { logger } from '../../lib/logger.js';

const AT_ONCE = 4;
const looking = new Set<string>();

/** Tells every open page of this workspace that its orders are not what they were. */
export function ordersChanged(tenantId: string) {
  broadcastToTenant(tenantId, 'orders:changed', {});
}

/**
 * Finds the open orders of a workspace that have an address and no place on
 * the map, whatever way they came in, and looks the places up behind the
 * scenes. Called when orders come in and when somebody opens the plan.
 */
export function lookUpPlaces(tenantId: string): void {
  if (looking.has(tenantId)) return;
  looking.add(tenantId);
  void run(tenantId)
    .catch((err) => logger.error({ err, tenantId }, '[places] looking up addresses failed'))
    .finally(() => looking.delete(tenantId));
}

async function run(tenantId: string) {
  const open = await db.select({ id: orders.id, address: orders.deliveryAddress }).from(orders)
    .where(and(eq(orders.tenantId, tenantId), inArray(orders.status, ['received', 'assigned']), isNull(orders.deliveryLat)))
    .limit(1000);
  let found = 0;
  const queue = open.values();
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (const order of queue) {
      const place = await findPlace(order.address as Address);
      if (!place) continue;
      // Somebody may have set a pin in the meantime; theirs counts.
      await db.update(orders).set({ deliveryLat: String(place.lat), deliveryLng: String(place.lng) })
        .where(and(eq(orders.id, order.id), isNull(orders.deliveryLat)));
      found += 1;
    }
  }));
  if (found) ordersChanged(tenantId);
}

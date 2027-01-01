import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { dwellTimesMinutes } from '@homer-io/shared';
import { timeRoute, type PlanProblem } from '@homer-io/shared/planning';
import { db } from '../../lib/db/index.js';
import { drivers } from '../../lib/db/schema/drivers.js';
import { orders } from '../../lib/db/schema/orders.js';
import { routes } from '../../lib/db/schema/routes.js';
import { vehicles } from '../../lib/db/schema/vehicles.js';
import { HttpError, NotFoundError } from '../../lib/errors.js';
import { dayOrigin, localDate } from '../../lib/local-day.js';
import { searchPlan } from '../../lib/planning/search.js';
import { streetsThrough, travelBetween } from '../../lib/routing/travel.js';
import { ordersChanged } from '../orders/places.js';
import { getOrgSettings } from '../settings/service.js';
import { jobOf, latLng, placeOf, type LatLng } from './day.js';

/** When a customer gets it, and how late that is. */
interface Visit { customer: string; at: Date; late: number }

export interface BetterOrder {
  /** The same stops, driven as they are now and in the best order. */
  before: Visit[];
  after: Visit[];
  /** Meters saved. Below zero when it is a detour for somebody who waits. */
  saves: number;
}

/** What the best order of a route would change. Null when it is driven that way already. */
export async function betterOrder(tenantId: string, routeId: string): Promise<BetterOrder | null> {
  const found = await findOrder(tenantId, routeId);
  if (!found) return null;
  const { problem, open, ids, origin } = found;
  const now = open.map((o) => o.id);
  if (ids.join() === now.join()) return null;
  const name = new Map(open.map((o) => [o.id, o.recipientName]));
  const [before, after] = [now, ids].map((list) => timeRoute(problem, routeId, list));
  const visits = (t: typeof before): Visit[] => t.stops.map((s) => ({ customer: name.get(s.jobId)!, at: new Date(origin.getTime() + s.arrive * 1000), late: Math.round(s.late / 60) }));
  return { before: visits(before), after: visits(after), saves: before.driveMeters - after.driveMeters };
}

/** Puts the stops of one route in the best order. Stops already done keep their place in front. */
export async function orderRoute(tenantId: string, routeId: string): Promise<{ ordered: boolean }> {
  const found = await findOrder(tenantId, routeId);
  if (!found) return { ordered: false };
  const { problem, all, open, ids, start, end, streets } = found;
  const t = timeRoute(problem, routeId, ids);
  const at = new Map(open.map((o) => [o.id, placeOf(o)!]));
  const line = streets ? await streetsThrough([start, ...ids.map((id) => at.get(id)!), end]) : null;
  const rest = all.filter((o) => !ids.includes(o.id)).map((o) => o.id);
  const order = [...rest, ...ids];

  await db.transaction(async (tx) => {
    const rows = sql.join(order.map((id, i) => sql`(${id}::uuid, ${i + 1}::int)`), sql`, `);
    await tx.execute(sql`update orders set stop_sequence = p.seq, updated_at = now() from (values ${rows}) as p(id, seq) where orders.id = p.id and orders.tenant_id = ${tenantId}`);
    await tx.update(routes).set({
      totalDistance: (t.driveMeters / 1000).toFixed(2),
      totalDuration: Math.round((t.back - t.depart) / 60),
      waypoints: line ? [line] : [],
      optimizationNotes: streets ? null : 'Times are approximate: the street router did not answer.',
      updatedAt: new Date(),
    }).where(and(eq(routes.id, routeId), inArray(routes.status, ['draft', 'planned', 'in_progress'])));
  });
  ordersChanged(tenantId);
  return { ordered: true };
}

/** The best order for the stops a route still has, or null when there is nothing to choose. */
async function findOrder(tenantId: string, routeId: string) {
  const [found] = await db.select({ route: routes, vehicle: vehicles, driver: drivers }).from(routes)
    .leftJoin(vehicles, eq(routes.vehicleId, vehicles.id)).leftJoin(drivers, eq(routes.driverId, drivers.id))
    .where(and(eq(routes.id, routeId), eq(routes.tenantId, tenantId))).limit(1);
  if (!found) throw new NotFoundError('Route not found');
  const { route, vehicle, driver } = found;
  if (route.status === 'completed' || route.status === 'cancelled') throw new HttpError(422, 'This route is over');

  const all = await db.select().from(orders).where(and(eq(orders.routeId, routeId), eq(orders.tenantId, tenantId))).orderBy(asc(orders.stopSequence));
  const open = all.filter((o) => ['received', 'assigned', 'in_transit'].includes(o.status) && placeOf(o));
  if (open.length < 2) return null;

  const now = new Date();
  const zone = (await getOrgSettings(tenantId)).timezone;
  const running = route.status === 'in_progress';
  const leaves = !running && route.plannedStartAt && route.plannedStartAt > now ? route.plannedStartAt : now;
  const origin = dayOrigin(localDate(leaves, zone), zone);
  const from = (leaves.getTime() - origin.getTime()) / 1000;
  const depot = latLng(route.depotLat, route.depotLng);
  const van = driver && latLng(driver.currentLat, driver.currentLng);
  const start: LatLng = (running ? van ?? depot : depot ?? van) ?? placeOf(open[0])!;
  const end = depot ?? start;

  const dwell = dwellTimesMinutes[vehicle?.type ?? 'van'];
  const { travel, streets } = await travelBetween([start, end, ...open.map((o) => placeOf(o)!)]);
  const problem: PlanProblem = {
    travel,
    // All stops are on this van already, so nothing is left behind, however late it comes.
    jobs: open.map((o, i) => ({ ...jobOf(o, i + 2, origin, from, dwell), priority: 1000 })),
    vans: [{ id: routeId, start: 0, end: 1, shift: [from, Math.max(18 * 3600, from + 3600)] }],
  };
  // A fixed number of rounds, so that what was shown before the yes is what happens after it.
  const plan = await searchPlan(problem, { rounds: 1500 });
  return { problem, all, open, ids: plan.routes[routeId], origin, start, end, streets };
}

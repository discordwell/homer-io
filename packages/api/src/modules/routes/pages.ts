import { and, asc, eq, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import type { RouteDays, RouteLine, RouteSheet, RouteState, RouteStop } from '@homer-io/shared';
import { timeRoute } from '@homer-io/shared/planning';
import { db } from '../../lib/db/index.js';
import { activityLog } from '../../lib/db/schema/activity-log.js';
import { drivers } from '../../lib/db/schema/drivers.js';
import { orders } from '../../lib/db/schema/orders.js';
import { proofOfDelivery } from '../../lib/db/schema/proof-of-delivery.js';
import { routes } from '../../lib/db/schema/routes.js';
import { vehicles } from '../../lib/db/schema/vehicles.js';
import { NotFoundError } from '../../lib/errors.js';
import { localDate } from '../../lib/local-day.js';
import { loadDay } from '../dispatch/day.js';
import { getOrgSettings } from '../settings/service.js';
import { HOME, arrivals, isOpen, lineOf, placeOf, stopOf, type Order } from './stops.js';

const DAYS_AT_ONCE = 14;

const STATE: Record<(typeof routes.$inferSelect)['status'], RouteState> = {
  draft: 'draft', planned: 'sent', in_progress: 'out', completed: 'done', cancelled: 'off',
};

async function placeAndTime(tenantId: string, now: Date) {
  const org = await getOrgSettings(tenantId);
  return { timezone: org.timezone, units: org.units === 'metric' ? 'metric' as const : 'imperial' as const, today: localDate(now, org.timezone) };
}

/** The day a route belongs to. One of an earlier day that never left belongs to today, as on the board. */
function dayOf({ timezone, today }: { timezone: string; today: string }): SQL<string> {
  const date = sql`(coalesce(${routes.actualStartAt}, ${routes.plannedStartAt}, ${routes.createdAt}) at time zone ${timezone})::date`;
  return sql<string>`(case when ${routes.status} in ('draft', 'planned') then greatest(${date}, ${today}::date) else ${date} end)::text`;
}

/** Orders a driver brought back from a route and that are off it since, to be planned again. */
async function broughtBack(tenantId: string, routeIds: string[]) {
  if (!routeIds.length) return [];
  const route = sql<string>`${activityLog.metadata}->>'routeId'`;
  return db.select({ order: orders, routeId: route, at: activityLog.createdAt, reason: sql<string | null>`${activityLog.metadata}->>'failureReason'` })
    .from(activityLog).innerJoin(orders, eq(orders.id, activityLog.entityId))
    .where(and(eq(activityLog.tenantId, tenantId), eq(activityLog.action, 'order_failed'), inArray(route, routeIds),
      or(isNull(orders.routeId), ne(sql`${orders.routeId}::text`, route))))
    .orderBy(asc(activityLog.createdAt));
}

const rows = () => db.select({ route: routes, driver: drivers, vehicle: { name: vehicles.name, type: vehicles.type } }).from(routes)
  .leftJoin(drivers, eq(routes.driverId, drivers.id)).leftJoin(vehicles, eq(routes.vehicleId, vehicles.id));
type Row = Awaited<ReturnType<typeof rows>>[number];

function lineOfRoute({ route, driver, vehicle }: Row, count: Pick<RouteLine, 'stops' | 'delivered' | 'cameBack'>): RouteLine {
  const from = route.actualStartAt ?? route.plannedStartAt;
  const to = route.actualEndAt ?? route.plannedEndAt;
  return {
    id: route.id, state: STATE[route.status],
    driver: driver && { id: driver.id, name: driver.name, phone: driver.phone, color: driver.color },
    vehicle: vehicle?.name ?? null,
    ...count,
    meters: Number(route.totalDistance ?? 0) * 1000,
    from: from?.toISOString() ?? null, to: to?.toISOString() ?? null,
  };
}

/** The routes by day, the newest first. */
export async function listRouteDays(tenantId: string, before?: string, now = new Date()): Promise<RouteDays> {
  const place = await placeAndTime(tenantId, now);
  const day = dayOf(place);
  const mine = and(eq(routes.tenantId, tenantId), or(ne(routes.status, 'cancelled'), sql`${routes.totalStops} > 0`));
  const dates = (await db.selectDistinct({ date: day }).from(routes)
    .where(and(mine, before ? sql`${day} < ${before}` : undefined)).orderBy(sql`1 desc`).limit(DAYS_AT_ONCE + 1)).map((d) => d.date);
  const shown = dates.slice(0, DAYS_AT_ONCE);
  if (!shown.length) return { ...place, days: [], before: null };

  const list = await db.select({ id: routes.id, date: day }).from(routes).where(and(mine, inArray(day, shown)));
  const ids = list.map((r) => r.id);
  const [found, counts, back] = await Promise.all([
    rows().where(inArray(routes.id, ids)).orderBy(asc(routes.plannedStartAt), asc(drivers.name)),
    db.select({
      routeId: orders.routeId, stops: sql<number>`count(*)::int`,
      delivered: sql<number>`count(*) filter (where ${orders.status} = 'delivered')::int`,
      cameBack: sql<number>`count(*) filter (where ${orders.status} in ('failed', 'returned'))::int`,
    }).from(orders).where(and(eq(orders.tenantId, tenantId), inArray(orders.routeId, ids))).groupBy(orders.routeId),
    broughtBack(tenantId, ids),
  ]);
  const dateOf = new Map(list.map((r) => [r.id, r.date]));
  const lines = found.map((row) => {
    const own = counts.find((c) => c.routeId === row.route.id);
    const gone = back.filter((b) => b.routeId === row.route.id).length;
    return lineOfRoute(row, { stops: (own?.stops ?? 0) + gone, delivered: own?.delivered ?? 0, cameBack: (own?.cameBack ?? 0) + gone });
  });
  return {
    ...place,
    days: shown.map((date) => ({ date, routes: lines.filter((l) => dateOf.get(l.id) === date && l.stops > 0) })).filter((d) => d.routes.length > 0),
    before: dates.length > shown.length ? shown[shown.length - 1] : null,
  };
}

/** One route with all its stops: when each is promised, when it is expected or was done, and what came back. */
export async function getRouteSheet(tenantId: string, id: string, now = new Date()): Promise<RouteSheet> {
  const [row] = await rows().where(and(eq(routes.id, id), eq(routes.tenantId, tenantId))).limit(1);
  if (!row) throw new NotFoundError('Route not found');
  const { route, driver, vehicle } = row;
  const place = await placeAndTime(tenantId, now);
  const [[{ date }], own, returned, proofs] = await Promise.all([
    db.select({ date: dayOf(place) }).from(routes).where(eq(routes.id, id)),
    db.select().from(orders).where(and(eq(orders.routeId, id), eq(orders.tenantId, tenantId))).orderBy(asc(orders.stopSequence), asc(orders.createdAt)),
    broughtBack(tenantId, [id]),
    db.select({ orderId: proofOfDelivery.orderId }).from(proofOfDelivery).where(and(eq(proofOfDelivery.tenantId, tenantId), eq(proofOfDelivery.routeId, id))),
  ]);

  const van = route.status === 'in_progress' && driver ? placeOf(driver.currentLat, driver.currentLng) : null;
  const ahead = own.filter(isOpen);
  const line = lineOfRoute(row, { stops: own.length + returned.length, delivered: own.filter((o) => o.status === 'delivered').length, cameBack: own.filter((o) => !isOpen(o) && o.status !== 'delivered').length + returned.length });
  const planned = route.status === 'draft' || route.status === 'planned' ? await asOnTheBoard(tenantId, driver?.id ?? null, date, now) : null;
  const start = placeOf(route.depotLat, route.depotLng);
  const expected = van ? await arrivals(id, van, ahead, vehicle?.type ?? 'van', now.getTime(), start) : planned?.starts ?? new Map<string, Date>();
  const back = expected.get(HOME)?.toISOString();
  const proven = new Set(proofs.map((p) => p.orderId));

  const stop = (o: Order, more: Partial<RouteStop> = {}): RouteStop => ({
    ...stopOf(o, expected.get(o.id) ?? null, now.getTime(), !!van && o.id === ahead[0]?.id),
    parcels: o.packageCount, reason: o.failureReason, proof: proven.has(o.id), again: false, ...more,
  });
  const stops = own.map((o) => stop(o, planned ? { late: planned.late.get(o.id) ?? 0 } : {}));
  for (const { order, at, reason } of returned) {
    // Its place is among the doors before and after.
    const next = stops.findIndex((s) => !s.doneAt || s.doneAt > at.toISOString());
    stops.splice(next < 0 ? stops.length : next, 0, stop(order, { state: 'failed', arrives: null, late: 0, promisedFrom: null, promisedUntil: null, doneAt: at.toISOString(), reason, again: true }));
  }

  return {
    ...place, date, stops, van, start,
    route: { ...line, ...planned?.route, ...(back && { to: back }) },
    line: lineOf(route.waypoints),
  };
}

/** The times the board shows for this driver's stops, so that the two never differ. */
async function asOnTheBoard(tenantId: string, driverId: string | null, date: string, now: Date) {
  if (!driverId) return null;
  const { board } = await loadDay(tenantId, date, now);
  if (!board.plan.routes[driverId]?.length) return null;
  const t = timeRoute(board.problem, driverId, board.plan.routes[driverId]);
  const at = (seconds: number) => new Date(Date.parse(board.origin) + seconds * 1000);
  return {
    starts: new Map(t.stops.map((s) => [s.jobId, at(s.start)])),
    late: new Map(t.stops.map((s) => [s.jobId, Math.round(s.late / 60)])),
    route: { from: at(t.depart).toISOString(), to: at(t.back).toISOString(), meters: t.driveMeters },
  };
}

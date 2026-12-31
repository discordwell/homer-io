import { and, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { encodePolyline } from '@homer-io/shared';
import { solvePlan, type PlanJob } from '@homer-io/shared/planning';
import { db } from '../../lib/db/index.js';
import { drivers } from '../../lib/db/schema/drivers.js';
import { notifications } from '../../lib/db/schema/notifications.js';
import { orders } from '../../lib/db/schema/orders.js';
import { routes } from '../../lib/db/schema/routes.js';
import { tenants } from '../../lib/db/schema/tenants.js';
import { users } from '../../lib/db/schema/users.js';
import type { GeneratedAddress } from '../../lib/geocoding.js';
import { flowerOrder } from './flower-orders.js';
import { placesNear } from './places.js';
import { metersBetween, streetTrip, travelBetween, type LngLat, type Trip } from './streets.js';

const OPEN_ORDERS = 25;
const STOPS_PER_VAN = 10;
/** Vans that stay at the shop, ready for the orders that wait for a plan. */
const FREE_VANS = 2;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HALF_HOUR = 30 * MINUTE;

const at = (p: { lat: number; lng: number }): LngLat => [p.lng, p.lat];
const halfHourBefore = (ms: number) => Math.floor(ms / HALF_HOUR) * HALF_HOUR;

/** The shop's own address, kept in the workspace's settings. */
export function shopOf(settings: unknown): GeneratedAddress | null {
  const depot = (settings as { depot?: { address: { street: string; city: string; state: string; zip: string }; lat: number; lng: number } } | null)?.depot;
  return depot ? { name: depot.address.street, city: depot.address.city, state: depot.address.state, zip: depot.address.zip, lat: depot.lat, lng: depot.lng } : null;
}

export function pointAlong(line: LngLat[], meters: number): { at: LngLat; heading: number } {
  let left = meters;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const length = metersBetween(a, b);
    if (length > 0 && (left <= length || i === line.length - 1)) {
      const k = Math.min(1, left / length);
      const turn = Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * (180 / Math.PI);
      return { at: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], heading: Math.round((turn + 360) % 360) };
    }
    left -= length;
  }
  return { at: line[line.length - 1], heading: 0 };
}

/**
 * Gives a demo workspace a day at work: vans on the road with some stops done,
 * and orders that wait for a plan. Fills up what is missing, so it also brings
 * back to life a workspace whose day has ended.
 */
export async function startDay(tenantId: string, now = Date.now()): Promise<void> {
  const [tenant] = await db.select({ settings: tenants.settings, timezone: tenants.timezone }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const shop = shopOf(tenant?.settings);
  if (!shop) return;

  const [fleet, active, open] = await Promise.all([
    db.select().from(drivers).where(and(eq(drivers.tenantId, tenantId), isNotNull(drivers.currentVehicleId))).orderBy(drivers.createdAt, drivers.name),
    db.select({ driverId: routes.driverId }).from(routes).where(and(eq(routes.tenantId, tenantId), inArray(routes.status, ['planned', 'in_progress']))),
    db.select({ address: orders.deliveryAddress }).from(orders).where(and(eq(orders.tenantId, tenantId), inArray(orders.status, ['received', 'assigned']))),
  ]);
  const busy = new Set(active.map((r) => r.driverId));
  // A driver with an account of their own drives for real.
  const free = fleet.filter((d) => !busy.has(d.id) && !d.userId);
  const leaving = active.length === 0 ? free.slice(0, Math.max(0, free.length - FREE_VANS)) : [];

  const taken = new Set(open.map((o) => (o.address as { street?: string }).street));
  const places = (await placesNear(shop.lat, shop.lng)).filter((p) => !taken.has(p.name)).sort(() => Math.random() - 0.5);

  if (leaving.length) await putOnTheRoad(tenantId, shop, leaving, places.splice(0, leaving.length * STOPS_PER_VAN), now, tenant.timezone);

  const missing = Math.max(0, OPEN_ORDERS - open.length);
  if (missing) {
    await db.insert(orders).values(places.slice(0, missing).map((place) => {
      const start = halfHourBefore(now) + HALF_HOUR * Math.floor(Math.random() * 6);
      const length = HALF_HOUR * (4 + Math.floor(Math.random() * 3));
      const anyTime = Math.random() < 0.12;
      return {
        ...flowerOrder(tenantId, place),
        status: 'received' as const,
        timeWindowStart: anyTime ? null : new Date(start),
        timeWindowEnd: anyTime ? null : new Date(start + length),
        createdAt: new Date(now - (1 + Math.random() * 14) * 60 * MINUTE),
      };
    }));
  }
}

async function putOnTheRoad(tenantId: string, shop: GeneratedAddress, team: (typeof drivers.$inferSelect)[], places: GeneratedAddress[], now: number, timezone: string) {
  const customers = places.map((place) => ({ place, order: flowerOrder(tenantId, place) }));
  const travel = await travelBetween([at(shop), ...places.map(at)]);
  const jobs: PlanJob[] = customers.map((c, i) => ({ id: String(i), place: i + 1, service: (c.order.serviceDurationMinutes ?? 4) * 60 }));
  const plan = solvePlan({
    jobs,
    vans: team.map((d) => ({ id: d.id, start: 0, end: 0, shift: [0, 10 * 3600], maxStops: STOPS_PER_VAN + 1 })),
    travel,
  }, { rounds: 400, fairness: 1 });

  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', hourCycle: 'h23' }).format(now));
  const time = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';

  await Promise.all(team.map(async (driver, v) => {
    const stops = plan.routes[driver.id].map((id) => customers[Number(id)]);
    if (stops.length < 3) return;
    const trips: Trip[] = await Promise.all(stops.map((s, i) => streetTrip(at(i ? stops[i - 1].place : shop), at(s.place))));
    const service = (i: number) => (stops[i].order.serviceDurationMinutes ?? 4) * MINUTE;

    // The van is on its way to stop `done`, a part of the trip behind it.
    const done = Math.min(stops.length - 2, 2 + v);
    const driven = 0.25 + Math.random() * 0.4;
    const leave: number[] = [];
    leave[done] = now - trips[done].seconds * SECOND * driven;
    for (let i = done; i > 0; i--) leave[i - 1] = leave[i] - service(i - 1) - trips[i - 1].seconds * SECOND;
    const arrive = stops.map((_, i) => (i <= done ? leave[i] + trips[i].seconds * SECOND : 0));
    for (let i = done + 1; i < stops.length; i++) arrive[i] = arrive[i - 1] + service(i - 1) + trips[i].seconds * SECOND;

    const nobodyHome = v === 0 ? done - 1 : -1;
    const late = v === 1 ? Math.min(done + 2, stops.length - 1) : -1;
    const [route] = await db.insert(routes).values({
      tenantId,
      name: `${driver.name.split(' ')[0]}, ${time}`,
      status: 'in_progress',
      driverId: driver.id,
      vehicleId: driver.currentVehicleId,
      depotAddress: { street: shop.name, city: shop.city, state: shop.state, zip: shop.zip },
      depotLat: String(shop.lat),
      depotLng: String(shop.lng),
      totalStops: stops.length,
      completedStops: done,
      plannedStartAt: new Date(leave[0]),
      actualStartAt: new Date(leave[0]),
      plannedEndAt: new Date(arrive[stops.length - 1] + 20 * MINUTE),
      totalDistance: (trips.reduce((s, t) => s + t.meters, 0) / 1000).toFixed(2),
      totalDuration: Math.round((arrive[stops.length - 1] - leave[0]) / MINUTE),
      waypoints: trips.every((t) => t.streets) ? [encodePolyline(trips.flatMap((t) => t.line))] : [],
    }).returning({ id: routes.id });

    await db.insert(orders).values(stops.map(({ order }, i) => {
      const end = i === late
        ? halfHourBefore(arrive[i] - 8 * MINUTE)
        : halfHourBefore(arrive[i] + 12 * MINUTE) + HALF_HOUR * (1 + Math.floor(Math.random() * 2));
      const failed = i === nobodyHome;
      return {
        ...order,
        routeId: route.id,
        stopSequence: i + 1,
        status: i >= done ? 'in_transit' as const : failed ? 'failed' as const : 'delivered' as const,
        completedAt: i < done ? new Date(arrive[i] + service(i)) : null,
        failureReason: failed ? 'Nobody home' : null,
        failureCategory: failed ? 'not_home' as const : null,
        timeWindowStart: new Date(end - 4 * HALF_HOUR),
        timeWindowEnd: new Date(end),
        createdAt: new Date(leave[0] - (2 + Math.random() * 14) * 60 * MINUTE),
      };
    }));

    const position = pointAlong(trips[done].line, trips[done].meters * driven);
    await db.update(drivers).set({
      status: 'on_route', currentLat: position.at[1].toFixed(6), currentLng: position.at[0].toFixed(6), lastLocationAt: new Date(now), updatedAt: new Date(now),
    }).where(eq(drivers.id, driver.id));

    if (nobodyHome >= 0) {
      const [owner] = await db.select({ id: users.id }).from(users).where(eq(users.tenantId, tenantId)).limit(1);
      if (owner) {
        await db.insert(notifications).values({
          tenantId, userId: owner.id, type: 'delivery_failed', title: `Nobody home: ${stops[nobodyHome].order.recipientName}`,
          body: `${stops[nobodyHome].place.name}. ${driver.name.split(' ')[0]} brings it back.`, data: { routeId: route.id },
          createdAt: new Date(arrive[nobodyHome] + service(nobodyHome)),
        });
      }
    }
  }));
}

/** Moves the day's open work by the time nobody looked, so that a visitor finds it as they left it. */
export async function shiftDay(tenantId: string, ms: number): Promise<void> {
  const by = sql.raw(`interval '${Math.round(ms / SECOND)} seconds'`);
  const running = db.select({ id: routes.id }).from(routes).where(and(eq(routes.tenantId, tenantId), inArray(routes.status, ['draft', 'planned', 'in_progress'])));
  await db.transaction(async (tx) => {
    await tx.update(orders).set({
      createdAt: sql`${orders.createdAt} + ${by}`,
      completedAt: sql`${orders.completedAt} + ${by}`,
      timeWindowStart: sql`${orders.timeWindowStart} + ${by}`,
      timeWindowEnd: sql`${orders.timeWindowEnd} + ${by}`,
    }).where(and(eq(orders.tenantId, tenantId), or(inArray(orders.status, ['received', 'assigned', 'in_transit']), inArray(orders.routeId, running))));
    await tx.update(routes).set({
      createdAt: sql`${routes.createdAt} + ${by}`,
      plannedStartAt: sql`${routes.plannedStartAt} + ${by}`,
      plannedEndAt: sql`${routes.plannedEndAt} + ${by}`,
      actualStartAt: sql`${routes.actualStartAt} + ${by}`,
    }).where(and(eq(routes.tenantId, tenantId), inArray(routes.status, ['draft', 'planned', 'in_progress'])));
  });
}

import { and, asc, count, desc, eq, gte, inArray, isNull, lt, min, or } from 'drizzle-orm';
import type { Today, TodayNeed, TodayStop, TodayVan } from '@homer-io/shared';
import { db } from '../../lib/db/index.js';
import { drivers } from '../../lib/db/schema/drivers.js';
import { orders } from '../../lib/db/schema/orders.js';
import { routes } from '../../lib/db/schema/routes.js';
import { orgSettings } from '../../lib/db/schema/settings.js';
import { tenants } from '../../lib/db/schema/tenants.js';
import { vehicles } from '../../lib/db/schema/vehicles.js';
import { dayOrigin, localDate } from '../../lib/local-day.js';
import { getOsrmETAs } from '../../lib/routing/index.js';
import type { DaySettings } from '../dispatch/day.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Less than this is not worth a call. */
const LATE_MIN = 5;
const NOT_LEFT_MIN = 10;
/** Orders promised for later than this are not today's work. */
const AHEAD = 12 * HOUR;
/** A day ends at four in the morning. */
const NIGHT = 4 * HOUR;

type Order = typeof orders.$inferSelect;

const place = (lat: string | null, lng: string | null): [number, number] | null => (lat && lng ? [Number(lng), Number(lat)] : null);
const streetOf = (o: Order) => (o.deliveryAddress as { street?: string } | null)?.street ?? '';

function stopOf(o: Order, arrives: Date | null, now: number, next = false): TodayStop {
  const done = o.status === 'delivered';
  const failed = o.status === 'failed' || o.status === 'returned';
  const due = o.timeWindowEnd?.getTime();
  const late = done || failed || !due ? 0 : Math.round((Math.max(arrives?.getTime() ?? 0, now) - due) / MINUTE);
  return {
    id: o.id,
    n: o.stopSequence ?? 0,
    name: o.recipientName,
    street: streetOf(o),
    phone: o.recipientPhone,
    note: o.notes,
    at: place(o.deliveryLat, o.deliveryLng),
    state: done ? 'done' : failed ? 'failed' : next ? 'next' : 'open',
    promisedFrom: o.timeWindowStart?.toISOString() ?? null,
    promisedUntil: o.timeWindowEnd?.toISOString() ?? null,
    arrives: arrives?.toISOString() ?? null,
    doneAt: o.completedAt?.toISOString() ?? null,
    late: late > LATE_MIN ? late : 0,
  };
}

/** Everything the first screen shows, in one answer. */
export async function getToday(tenantId: string, now = Date.now()): Promise<Today> {
  const [[tenant], team, rounds, [toPlan]] = await Promise.all([
    db.select({ name: tenants.name, settings: tenants.settings, timezone: tenants.timezone, set: orgSettings.timezone }).from(tenants)
      .leftJoin(orgSettings, eq(orgSettings.tenantId, tenants.id)).where(eq(tenants.id, tenantId)).limit(1),
    db.select({ driver: drivers, vehicle: { name: vehicles.name, type: vehicles.type } }).from(drivers)
      .leftJoin(vehicles, eq(drivers.currentVehicleId, vehicles.id))
      // The order the planning board uses, so that a van has one color everywhere.
      .where(eq(drivers.tenantId, tenantId)).orderBy(asc(drivers.name), asc(drivers.id)),
    db.select().from(routes)
      .where(and(eq(routes.tenantId, tenantId), inArray(routes.status, ['draft', 'planned', 'in_progress']),
        or(isNull(routes.plannedStartAt), lt(routes.plannedStartAt, new Date(now + AHEAD)))))
      .orderBy(asc(routes.plannedStartAt), asc(routes.createdAt)),
    db.select({ count: count(), firstUntil: min(orders.timeWindowEnd) }).from(orders)
      .where(and(eq(orders.tenantId, tenantId), eq(orders.status, 'received'), isNull(orders.routeId),
        or(isNull(orders.timeWindowStart), lt(orders.timeWindowStart, new Date(now + AHEAD))))),
  ]);

  const timezone = tenant.set ?? tenant.timezone;
  const settings = tenant.settings as DaySettings | null;
  const offToday = (driverId: string) => !!settings?.off?.includes(`${localDate(new Date(now), timezone)} ${driverId}`);
  const dayStart = new Date(dayOrigin(localDate(new Date(now - NIGHT), timezone), timezone).getTime() + NIGHT);
  const open = rounds.map((r) => r.id);
  const out = rounds.filter((r) => r.status === 'in_progress').map((r) => r.id);
  const [onRounds, ended] = await Promise.all([
    open.length ? db.select().from(orders).where(and(eq(orders.tenantId, tenantId), inArray(orders.routeId, open))).orderBy(asc(orders.stopSequence)) : [],
    db.select({ order: orders, driverId: routes.driverId }).from(orders).leftJoin(routes, eq(orders.routeId, routes.id))
      .where(and(eq(orders.tenantId, tenantId), inArray(orders.status, ['delivered', 'failed']),
        or(gte(orders.completedAt, dayStart), out.length ? inArray(orders.routeId, out) : undefined)))
      .orderBy(desc(orders.completedAt)),
  ]);

  const needs: TodayNeed[] = [];
  const vans = await Promise.all(team.map(async ({ driver, vehicle }): Promise<TodayVan> => {
    const mine = rounds.filter((r) => r.driverId === driver.id && r.status !== 'draft');
    const round = mine.find((r) => r.status === 'in_progress') ?? mine[0];
    const at = place(driver.currentLat, driver.currentLng);
    const running = round?.status === 'in_progress';
    const list = round ? onRounds.filter((o) => o.routeId === round.id) : [];
    const ahead = list.filter((o) => !['delivered', 'failed', 'returned'].includes(o.status));

    // The estimate counts the time at the door; a customer waits for the van to arrive.
    const arrives = new Map<string, Date>();
    if (running && at && ahead.length) {
      const placed = ahead.filter((o) => o.deliveryLat && o.deliveryLng);
      const { stops } = await getOsrmETAs(round.id, [at[1], at[0]], placed.map((o) => ({
        orderId: o.id, sequence: o.stopSequence ?? 0, lat: Number(o.deliveryLat), lng: Number(o.deliveryLng), serviceDurationMinutes: o.serviceDurationMinutes ?? 4,
      })), vehicle?.type ?? 'van');
      stops.forEach((s, i) => { if (s.etaMinutes !== null) arrives.set(s.orderId, new Date(now + (s.etaMinutes - (placed[i].serviceDurationMinutes ?? 4)) * MINUTE)); });
    }
    const stops = list.map((o) => stopOf(o, arrives.get(o.id) ?? null, now, running && o.id === ahead[0]?.id));
    for (const stop of stops) if (stop.late) needs.push({ kind: 'late', vanId: driver.id, stop });
    const waited = round && !running && round.plannedStartAt ? Math.round((now - round.plannedStartAt.getTime()) / MINUTE) : 0;
    if (waited > NOT_LEFT_MIN) needs.push({ kind: 'not_left', vanId: driver.id, minutes: waited });

    return {
      id: driver.id,
      name: driver.name,
      vehicle: vehicle?.name ?? null,
      phone: driver.phone,
      state: running ? 'out' : round ? 'sent' : driver.status === 'offline' || offToday(driver.id) ? 'off' : 'in',
      at,
      round: round ? { id: round.id, name: round.name, line: lineOf(round.waypoints), stops } : null,
    };
  }));

  needs.sort((a, b) => (a.kind === 'late' && b.kind === 'late' ? b.stop.late - a.stop.late : a.kind === 'late' ? -1 : b.kind === 'late' ? 1 : 0));
  for (const { order, driverId } of ended) {
    if (order.status === 'failed') needs.push({ kind: 'not_delivered', vanId: driverId, reason: order.failureReason || 'Not delivered', stop: stopOf(order, null, now) });
  }
  const sizeOf = (id: string) => onRounds.filter((o) => o.routeId === id).length;
  for (const r of rounds) {
    if (!r.driverId && sizeOf(r.id)) needs.push({ kind: 'no_driver', roundId: r.id, name: r.name, stops: sizeOf(r.id) });
  }
  if (toPlan.count) needs.push({ kind: 'to_plan', count: toPlan.count, firstUntil: toPlan.firstUntil?.toISOString() ?? null });
  const drafts = rounds.filter((r) => r.status === 'draft' && r.driverId && sizeOf(r.id));
  if (drafts.length) needs.push({ kind: 'to_send', rounds: drafts.length, stops: drafts.reduce((s, r) => s + sizeOf(r.id), 0) });

  const depot = settings?.depot;
  return {
    shop: { name: tenant.name, at: depot ? [depot.lng, depot.lat] : null, timezone },
    vans,
    needs,
    delivered: ended.filter((e) => e.order.status === 'delivered').length,
    notDelivered: ended.filter((e) => e.order.status === 'failed').length,
    latest: ended.slice(0, 6).map(({ order, driverId }) => ({
      id: order.id, name: order.recipientName, street: streetOf(order), at: (order.completedAt ?? order.updatedAt).toISOString(), ok: order.status === 'delivered', vanId: driverId,
    })),
  };
}

function lineOf(waypoints: unknown): string | null {
  const line = Array.isArray(waypoints) ? waypoints[0] : null;
  return typeof line === 'string' && line ? line : null;
}

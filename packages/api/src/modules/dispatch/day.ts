import { createHash } from 'node:crypto';
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { dwellTimesMinutes, type VanDay } from '@homer-io/shared';
import type { DayBoard, Load, PlanJob, PlanVan, StopCard } from '@homer-io/shared/planning';
import { db } from '../../lib/db/index.js';
import { drivers } from '../../lib/db/schema/drivers.js';
import { orders } from '../../lib/db/schema/orders.js';
import { routes } from '../../lib/db/schema/routes.js';
import { tenants } from '../../lib/db/schema/tenants.js';
import { vehicles } from '../../lib/db/schema/vehicles.js';
import { cacheGet } from '../../lib/cache.js';
import { straightLeg } from '../../lib/geo.js';
import { dayOrigin, localDate, nextDate } from '../../lib/local-day.js';
import { travelBetween } from '../../lib/routing/travel.js';
import { getOrgSettings } from '../settings/service.js';

type OrderRow = typeof orders.$inferSelect;
type RouteRow = typeof routes.$inferSelect;
type VehicleRow = typeof vehicles.$inferSelect;
export type LatLng = [lat: number, lng: number];

const HOUR = 3600;
const DAY = 24 * HOUR;
/** More stops than this do not fit one board, one screen or one search. */
const MOST = 400;
const PRIORITY = { low: 0.5, normal: 1, high: 2, urgent: 4 } as const;

/** What the workspace has set for its days, in `tenants.settings`. */
export interface DaySettings {
  depot?: { label: string; lat: number; lng: number };
  workday?: { from: string; to: string };
  /** Who works other hours than usual, or not at all, by "2026-12-31 DRIVER_ID". */
  vanDays?: Record<string, Exclude<VanDay, 'usual'>>;
}

/** A day as the server needs it: the board, and the rows behind it. */
export interface Day {
  board: DayBoard;
  /** Draft and planned routes of the day, by driver. A van's first route is the one its lane is saved to. */
  routes: RouteRow[];
  vehicleOf: Map<string, string | null>;
}

export const pinsKey = (tenantId: string, date: string) => `plan:pins:${tenantId}:${date}`;

export const latLng = (lat: string | null, lng: string | null): LatLng | null => (lat && lng ? [Number(lat), Number(lng)] : null);
export const placeOf = (o: OrderRow) => latLng(o.deliveryLat, o.deliveryLng);

function capacityOf(v: VehicleRow | undefined): Load | undefined {
  return v && { weight: Number(v.capacityWeight ?? 0), volume: Number(v.capacityVolume ?? 0), count: v.capacityCount ?? 0 };
}

function seconds(clock: string): number {
  const [h, m] = clock.split(':').map(Number);
  return h * HOUR + m * 60;
}

/** The order's promise on the clock of the day. */
function windowOf(o: OrderRow, origin: Date): [number, number] | undefined {
  if (!o.timeWindowStart && !o.timeWindowEnd) return undefined;
  const at = (d: Date | null, otherwise: number) => (d ? (d.getTime() - origin.getTime()) / 1000 : otherwise);
  return [at(o.timeWindowStart, 0), at(o.timeWindowEnd, 2 * DAY)];
}

export function jobOf(o: OrderRow, place: number, origin: Date, earliest: number, dwell: number): PlanJob {
  const w = windowOf(o, origin);
  return {
    id: o.id, place,
    service: (o.serviceDurationMinutes ?? dwell) * 60,
    // Promised for an earlier day: as soon as possible, and shown as late.
    window: w && w[1] <= 0 ? [earliest - 60, earliest] : w,
    load: { weight: Number(o.weight ?? 0), volume: Number(o.volume ?? 0), count: o.packageCount },
    // The planner leaves out what would come hours late. A promise that is already
    // broken is no reason to stay in the shop, so it weighs more.
    priority: PRIORITY[o.priority] * (w && w[1] <= earliest ? 6 : 1),
  };
}

function hoursOf(set: { from: string; to: string }): [number, number] {
  const from = seconds(set.from);
  const to = seconds(set.to);
  return [from, to > from ? to : to + DAY];
}

/** 8:00 to 18:00 unless set. A promise that lies outside pulls the day longer. */
function workdayOf(set: DaySettings['workday'], promises: [number, number][]): [number, number] {
  if (set) return hoursOf(set);
  let [from, to] = [8 * HOUR, 18 * HOUR];
  for (const [open, close] of promises) {
    if (close > 0 && close < 8 * HOUR + HOUR / 2) from = Math.min(from, Math.max(0, open));
    if (open > 18 * HOUR - HOUR / 2) to = Math.max(to, close);
  }
  return [from, to];
}

/** When a van that is out now will be back, by the straight line. */
function backAt(from: LatLng, rest: OrderRow[], home: LatLng, dwell: number): number {
  let at = from;
  let time = 0;
  for (const o of rest) {
    const next = placeOf(o);
    if (!next) continue;
    time += straightLeg(at, next).seconds + (o.serviceDurationMinutes ?? dwell) * 60;
    at = next;
  }
  return time + straightLeg(at, home).seconds;
}

export function versionOf(rows: { id: string; status: string; orderIds: string[] }[]): string {
  return createHash('sha1').update(JSON.stringify(rows.map((r) => [r.id, r.status, r.orderIds]))).digest('hex').slice(0, 16);
}

/** Seconds at the door when the order does not say: the usual time of the vehicle most drivers have. */
function usualDwell(list: (VehicleRow | undefined)[]): number {
  const types = list.flatMap((v) => (v ? [v.type] : []));
  const usual = types.sort((a, b) => types.filter((t) => t === b).length - types.filter((t) => t === a).length)[0] ?? 'van';
  return dwellTimesMinutes[usual];
}

async function findStart(tenantId: string, set: DaySettings['depot'], crew: { currentLat: string | null; currentLng: string | null }[], stops: LatLng[]): Promise<DayBoard['start']> {
  if (set) return { label: set.label, at: [set.lng, set.lat], guessed: false };
  const [last] = await db.select().from(routes)
    .where(and(eq(routes.tenantId, tenantId), isNotNull(routes.depotLat), isNotNull(routes.depotLng)))
    .orderBy(desc(routes.createdAt)).limit(1);
  if (last) {
    const street = (last.depotAddress as { street?: string } | null)?.street;
    return { label: street || 'Start', at: [Number(last.depotLng), Number(last.depotLat)], guessed: false };
  }
  const known = crew.flatMap((d) => { const p = latLng(d.currentLat, d.currentLng); return p ? [p] : []; });
  const points = known.length ? known : stops;
  const middle = (k: 0 | 1) => points.reduce((s, p) => s + p[k], 0) / Math.max(1, points.length);
  return { label: 'Start', at: [middle(1), middle(0)], guessed: true };
}

/** `freed`: orders to be seen as if they were on no van, also when they are on their way. */
export async function loadDay(tenantId: string, wanted?: string, now = new Date(), freed: string[] = []): Promise<Day> {
  const [[tenant], org, crew, fleet, rows, [{ total }], running] = await Promise.all([
    db.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, tenantId)).limit(1),
    getOrgSettings(tenantId),
    db.select().from(drivers).where(eq(drivers.tenantId, tenantId)).orderBy(asc(drivers.name), asc(drivers.id)),
    db.select().from(vehicles).where(eq(vehicles.tenantId, tenantId)),
    db.select({ order: orders, route: routes }).from(orders).leftJoin(routes, eq(orders.routeId, routes.id))
      .where(stillOpen(tenantId, freed))
      .orderBy(asc(orders.routeId), asc(orders.stopSequence), asc(orders.timeWindowStart), asc(orders.createdAt), asc(orders.id))
      .limit(MOST * 3),
    db.select({ total: count() }).from(orders).leftJoin(routes, eq(orders.routeId, routes.id)).where(stillOpen(tenantId, freed)),
    db.select().from(routes).where(and(eq(routes.tenantId, tenantId), eq(routes.status, 'in_progress'), isNotNull(routes.driverId))),
  ]);
  const open = freed.length ? rows.map((r) => (freed.includes(r.order.id) ? { order: { ...r.order, routeId: null }, route: null } : r)) : rows;
  const settings = (tenant?.settings ?? {}) as DaySettings;
  const zone = org.timezone;
  const today = localDate(now, zone);
  const date = wanted ?? today;
  const origin = dayOrigin(date, zone);
  const clock = (at: Date) => (at.getTime() - origin.getTime()) / 1000;

  // A route of an earlier day that never started belongs to today, or its orders would be forgotten.
  const ofDay = (r: RouteRow) => {
    const t = r.plannedStartAt ? clock(r.plannedStartAt) : null;
    return date === today ? t === null || t < DAY : t !== null && t >= 0 && t < DAY;
  };
  const promised = new Map(open.map(({ order }) => [order.id, windowOf(order, origin)]));
  const mine = open.filter(({ order, route }) => (route ? ofDay(route) : (promised.get(order.id)?.[0] ?? 0) < DAY));

  const workday = workdayOf(settings.workday, mine.flatMap(({ order }) => { const w = promised.get(order.id); return w ? [w] : []; }));
  // In the last hour nobody plans today any more.
  if (!wanted && clock(now) > workday[1] - HOUR) return loadDay(tenantId, nextDate(today), now, freed);

  const shown = mine.filter(({ order }) => placeOf(order)).slice(0, MOST);
  // Always in the same order, whatever the plan is, so that the travel times are found again.
  const placed = [...shown].sort((a, b) => (a.order.id < b.order.id ? -1 : 1));
  const start = await findStart(tenantId, settings.depot, crew, placed.map(({ order }) => placeOf(order)!));
  const home: LatLng = [start.at[1], start.at[0]];

  const dayRoutes = [...new Map(mine.flatMap(({ route }) => (route ? [[route.id, route] as const] : []))).values()]
    // The route a driver already sees comes first: what is added goes there.
    .sort((a, b) => Number(b.status === 'planned') - Number(a.status === 'planned') || a.createdAt.getTime() - b.createdAt.getTime());
  const routesOf = (driverId: string) => dayRoutes.filter((r) => r.driverId === driverId);

  const dayOf = (driverId: string) => settings.vanDays?.[`${date} ${driverId}`];
  const off = new Set(crew.map((d) => d.id).filter((id) => dayOf(id) === 'off' && routesOf(id).length === 0));
  const ownHours = (driverId: string) => { const d = dayOf(driverId); return d && d !== 'off' ? hoursOf(d) : undefined; };
  const working = crew.filter((d) => !off.has(d.id));
  const vehicleOf = (id: string | null) => fleet.find((v) => v.id === id);
  const dwell = usualDwell(working.map((d) => vehicleOf(d.currentVehicleId)));

  const { travel, streets } = await travelBetween([home, ...placed.map(({ order }) => placeOf(order)!)]);
  const from = date === today ? Math.ceil(clock(now) / 300) * 300 : 0;
  const earliest = Math.max(workday[0], from);

  const rest = running.length
    ? await db.select().from(orders).where(and(inArray(orders.routeId, running.map((r) => r.id)), eq(orders.status, 'in_transit'))).orderBy(asc(orders.stopSequence))
    : [];
  const vans = working.map((d): PlanVan => {
    const out = date === today ? running.find((r) => r.driverId === d.id) : undefined;
    const back = out ? clock(now) + backAt(latLng(d.currentLat, d.currentLng) ?? home, rest.filter((o) => o.routeId === out.id), home, dwell) : 0;
    const [begins, ends] = ownHours(d.id) ?? workday;
    return {
      id: d.id, start: 0, end: 0,
      shift: [Math.max(begins, from, Math.ceil(back / 300) * 300), ends],
      capacity: capacityOf(vehicleOf(d.currentVehicleId)),
    };
  });

  const jobs = placed.map(({ order }, i) => jobOf(order, i + 1, origin, earliest, dwell));

  const known = new Set(jobs.map((j) => j.id));
  const plan: DayBoard['plan'] = {
    routes: Object.fromEntries(working.map((d) => [d.id, routesOf(d.id).flatMap((r) =>
      mine.filter(({ order }) => order.routeId === r.id && known.has(order.id)).map(({ order }) => order.id))])),
    left: [],
  };
  const onVan = new Set(Object.values(plan.routes).flat());
  plan.left = shown.map(({ order }) => order.id).filter((id) => !onVan.has(id));

  const pins = (await cacheGet<string[]>(pinsKey(tenantId, date))) ?? [];
  const stops = Object.fromEntries(placed.map(({ order }): [string, StopCard] => {
    const [lat, lng] = placeOf(order)!;
    const w = promised.get(order.id);
    return [order.id, {
      name: order.recipientName,
      street: (order.deliveryAddress as { street?: string }).street ?? '',
      at: [lng, lat],
      parcels: order.packageCount,
      phone: order.recipientPhone ?? undefined,
      note: order.notes ?? undefined,
      urgent: order.priority === 'urgent' || undefined,
      overdue: w && w[1] <= 0 && order.timeWindowEnd ? localDate(order.timeWindowEnd, zone) : undefined,
    }];
  }));

  const board: DayBoard = {
    date, origin: origin.toISOString(), units: org.units === 'metric' ? 'metric' : 'imperial',
    problem: { jobs, vans, travel }, stops,
    vans: Object.fromEntries(working.map((d) => [d.id, {
      name: d.name,
      color: d.color,
      vehicle: vehicleOf(d.currentVehicleId)?.name,
      out: (date === today && running.some((r) => r.driverId === d.id)) || undefined,
      hours: ownHours(d.id),
    }])),
    off: crew.filter((d) => off.has(d.id)).map((d) => ({ id: d.id, name: d.name })),
    lost: mine.filter(({ order }) => !placeOf(order)).map(({ order }) => ({ id: order.id, name: order.recipientName })),
    more: Math.max(0, total - open.length) + mine.filter(({ order }) => placeOf(order)).length - placed.length,
    start, workday, streets,
    version: versionOf(dayRoutes.map((r) => ({ id: r.id, status: r.status, orderIds: mine.filter(({ order }) => order.routeId === r.id).map(({ order }) => order.id) }))),
    plan,
    pinned: pins.filter((id) => onVan.has(id)),
    sent: working.filter((d) => routesOf(d.id)[0]?.status === 'planned').map((d) => d.id),
    geometry: Object.fromEntries(working.flatMap((d) => {
      const [main, second] = routesOf(d.id);
      const line = main && !second ? (main.waypoints as unknown[])[0] : undefined;
      return typeof line === 'string' ? [[d.id, line]] : [];
    })),
  };
  return { board, routes: dayRoutes, vehicleOf: new Map(working.map((d) => [d.id, d.currentVehicleId])) };
}

/** Orders nobody has started to bring. */
function stillOpen(tenantId: string, freed: string[]) {
  return and(
    eq(orders.tenantId, tenantId),
    or(
      and(inArray(orders.status, ['received', 'assigned']), or(isNull(orders.routeId), inArray(routes.status, ['draft', 'planned']))),
      freed.length ? and(inArray(orders.id, freed), inArray(orders.status, ['received', 'assigned', 'in_transit'])) : undefined,
    ),
  );
}

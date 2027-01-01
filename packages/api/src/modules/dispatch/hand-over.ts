import { and, asc, eq, inArray } from 'drizzle-orm';
import { timeRoute, vanOf, type Plan, type PlanProblem } from '@homer-io/shared/planning';
import { db } from '../../lib/db/index.js';
import { drivers } from '../../lib/db/schema/drivers.js';
import { orders } from '../../lib/db/schema/orders.js';
import { routes } from '../../lib/db/schema/routes.js';
import { logActivity } from '../../lib/activity.js';
import { straightLeg } from '../../lib/geo.js';
import { HttpError, NotFoundError } from '../../lib/errors.js';
import { localDate } from '../../lib/local-day.js';
import { searchPlan } from '../../lib/planning/search.js';
import { ordersChanged } from '../orders/places.js';
import { transitionRouteStatus } from '../routes/service.js';
import { getOrgSettings } from '../settings/service.js';
import { latLng, loadDay, type Day, type LatLng } from './day.js';
import { orderRoute } from './one-route.js';
import { setWorks, writePlan } from './service.js';

/**
 * Stops that get another driver in the middle of the day: a driver is sick, or
 * a van has too much. Unlike the planning board, this also takes stops of a
 * round that is on the road. Its van then brings the parcels back to the shop,
 * and nobody leaves with them before that.
 */
export interface HandOver {
  stops: number;
  takes: { driverId: string; driver: string; stops: string[]; back: Date }[];
  /** Who gets it after the promised time. */
  late: { customer: string; minutes: number }[];
  /** Whom no van can take today. */
  left: string[];
  parcelsBack: Date | null;
}

interface Wish {
  ids: string[];
  /** Only this driver. Otherwise whoever fits best. */
  to?: string;
  /** Not this one. */
  except?: string;
}

const OPEN = ['received', 'assigned', 'in_transit'] as const;
const HOUR = 3600;
const LATE = 5 * 60;
/** A fixed number of rounds, so that what is shown before the yes is what happens after it. */
const ROUNDS = 1500;

type Source = { id: string; status: typeof routes.$inferSelect.status; van: LatLng | null };

/** The rounds these stops are on now. */
async function sourcesOf(tenantId: string, ids: string[]): Promise<Source[]> {
  const rows = await db.selectDistinctOn([routes.id], { id: routes.id, status: routes.status, lat: drivers.currentLat, lng: drivers.currentLng })
    .from(orders).innerJoin(routes, eq(orders.routeId, routes.id)).leftJoin(drivers, eq(routes.driverId, drivers.id))
    .where(and(eq(orders.tenantId, tenantId), inArray(orders.id, ids)));
  return rows.map((r) => ({ id: r.id, status: r.status, van: latLng(r.lat, r.lng) }));
}

async function find(tenantId: string, { ids, to, except }: Wish, now: Date) {
  const zone = (await getOrgSettings(tenantId)).timezone;
  const [day, sources] = await Promise.all([loadDay(tenantId, localDate(now, zone), now, ids), sourcesOf(tenantId, ids)]);
  const { board } = day;
  const origin = Date.parse(board.origin);
  const home: LatLng = [board.start.at[1], board.start.at[0]];
  const back = Math.max(0, ...sources.filter((s) => s.status === 'in_progress' && s.van).map((s) => straightLeg(s.van!, home).seconds));
  const parcelsBack = back ? new Date(now.getTime() + back * 1000) : null;
  const ready = parcelsBack ? (parcelsBack.getTime() - origin) / 1000 : 0;

  const takers = new Set(board.problem.vans.map((v) => v.id).filter((id) => id !== except && (!to || id === to)));
  if (takers.size === 0) throw new HttpError(422, to ? 'That driver does not work today.' : 'Nobody else works today.');
  const problem: PlanProblem = {
    ...board.problem,
    vans: board.problem.vans.map((v) => {
      const from = Math.max(v.shift[0], ready);
      return takers.has(v.id) ? { ...v, shift: [from, Math.max(v.shift[1], from + 4 * HOUR)] } : v;
    }),
  };

  const moved = new Set(ids);
  const found = await searchPlan({
    travel: problem.travel,
    vans: problem.vans.filter((v) => takers.has(v.id)),
    // Customers wait for these already, so none stays behind for being late.
    jobs: problem.jobs.flatMap((j) => {
      const van = vanOf(board.plan, j.id);
      if (moved.has(j.id)) return [{ ...j, priority: 1000 }];
      return van && takers.has(van) ? [{ ...j, pinnedTo: van, priority: 1000 }] : [];
    }),
  }, { rounds: ROUNDS });

  const name = (id: string) => board.stops[id].name;
  const timed = [...takers].map((id) => ({ id, stops: (found.routes[id] ?? []).filter((s) => moved.has(s)), t: timeRoute(problem, id, found.routes[id] ?? []) }));
  const at = (seconds: number) => new Date(origin + seconds * 1000);
  const placed = new Set(problem.jobs.map((j) => j.id));
  const result: HandOver = {
    stops: ids.length,
    takes: timed.filter((v) => v.stops.length).map((v) => ({ driverId: v.id, driver: board.vans[v.id].name, stops: v.stops.map(name), back: at(v.t.back) })),
    late: timed.flatMap((v) => v.t.stops).filter((s) => moved.has(s.jobId) && s.late > LATE).map((s) => ({ customer: name(s.jobId), minutes: Math.round(s.late / 60) })),
    left: [...found.left.filter((id) => moved.has(id)).map(name), ...board.lost.filter((o) => moved.has(o.id) && !placed.has(o.id)).map((o) => o.name)],
    parcelsBack,
  };
  return { result, problem, routes: found.routes, sources, date: board.date };
}

/** Who would take them, and what it costs. Nothing changes. */
export async function previewHandOver(tenantId: string, wish: Wish, now = new Date()): Promise<HandOver> {
  return (await find(tenantId, wish, now)).result;
}

export async function handOver(tenantId: string, wish: Wish, userId?: string, now = new Date()): Promise<HandOver> {
  const { result, problem, routes: wanted, sources, date } = await find(tenantId, wish, now);
  await takeOff(tenantId, wish.ids, sources, userId);

  const day = await loadDay(tenantId, date, now);
  const open = new Set(day.board.problem.jobs.map((j) => j.id));
  const plan: Plan = {
    routes: Object.fromEntries(day.board.problem.vans.map((v) => [v.id, (wanted[v.id] ?? day.board.plan.routes[v.id]).filter((id) => open.has(id))])),
    left: [],
  };
  const onVan = new Set(Object.values(plan.routes).flat());
  plan.left = [...open].filter((id) => !onVan.has(id));
  const vans = day.board.problem.vans.map((v) => problem.vans.find((x) => x.id === v.id) ?? v);
  const later: Day = { ...day, board: { ...day.board, problem: { ...day.board.problem, vans } } };
  await writePlan(tenantId, later, plan, day.board.pinned);

  // Their driver had them already, so the new one gets them at once.
  if (sources.some((s) => s.status !== 'draft')) {
    const takers = result.takes.map((t) => t.driverId);
    const drafts = (await loadDay(tenantId, date, now)).routes.filter((r) => r.status === 'draft' && r.driverId && takers.includes(r.driverId));
    await Promise.all(drafts.map((r) => transitionRouteStatus(tenantId, r.id, 'planned', userId)));
  }
  await logActivity({ tenantId, userId, action: 'orders_reassigned', entityType: 'dispatch', metadata: { orderIds: wish.ids, to: result.takes.map((t) => t.driverId) } });
  ordersChanged(tenantId);
  return result;
}

/** Frees these stops. A round with nothing left to do is over. */
async function takeOff(tenantId: string, ids: string[], sources: Source[], userId?: string) {
  await db.update(orders).set({ status: 'received', routeId: null, stopSequence: null, updatedAt: new Date() })
    .where(and(eq(orders.tenantId, tenantId), inArray(orders.id, ids), inArray(orders.status, [...OPEN])));
  await Promise.all(sources.map(async ({ id, status }) => {
    const rest = await db.select({ status: orders.status }).from(orders).where(eq(orders.routeId, id));
    if (rest.length === 0 && status === 'draft') { await db.delete(routes).where(eq(routes.id, id)); return; }
    const ended = rest.filter((o) => !(OPEN as readonly string[]).includes(o.status)).length;
    await db.update(routes).set({ totalStops: rest.length, completedStops: ended, updatedAt: new Date() }).where(eq(routes.id, id));
    if (rest.length === 0) await transitionRouteStatus(tenantId, id, 'cancelled', userId);
    else if (ended === rest.length) await transitionRouteStatus(tenantId, id, 'completed', userId);
    else await orderRoute(tenantId, id);
  }));
}

/** What a driver still has to bring today. */
export async function stopsToCome(tenantId: string, driverId: string, now = new Date()): Promise<string[]> {
  const [driver] = await db.select({ id: drivers.id }).from(drivers).where(and(eq(drivers.id, driverId), eq(drivers.tenantId, tenantId))).limit(1);
  if (!driver) throw new NotFoundError('Driver not found');
  const day = await loadDay(tenantId, localDate(now, (await getOrgSettings(tenantId)).timezone), now);
  const running = await db.select({ id: routes.id }).from(routes).where(and(eq(routes.tenantId, tenantId), eq(routes.driverId, driverId), eq(routes.status, 'in_progress')));
  const rounds = [...running, ...day.routes.filter((r) => r.driverId === driverId)].map((r) => r.id);
  if (rounds.length === 0) return [];
  const rows = await db.select({ id: orders.id }).from(orders)
    .where(and(inArray(orders.routeId, rounds), inArray(orders.status, [...OPEN]))).orderBy(asc(orders.stopSequence));
  return rows.map((o) => o.id);
}

/** The driver goes home; the others take what is left. */
export async function driverOff(tenantId: string, driverId: string, userId?: string): Promise<HandOver | null> {
  const ids = await stopsToCome(tenantId, driverId);
  const result = ids.length ? await handOver(tenantId, { ids, except: driverId }, userId) : null;
  await setWorks(tenantId, driverId, localDate(new Date(), (await getOrgSettings(tenantId)).timezone), 'off');
  ordersChanged(tenantId);
  return result;
}

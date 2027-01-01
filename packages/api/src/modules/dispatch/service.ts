import { lookUpPlaces } from '../orders/places.js';
import { createHash, randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DaySetupInput, PlanDayInput, SavePlanInput, VanDay } from '@homer-io/shared';
import { moveJob, planAgain, timeRoute, type DayBoard, type DayPlan, type Plan } from '@homer-io/shared/planning';
import { db } from '../../lib/db/index.js';
import { drivers } from '../../lib/db/schema/drivers.js';
import { orders } from '../../lib/db/schema/orders.js';
import { routes } from '../../lib/db/schema/routes.js';
import { tenants } from '../../lib/db/schema/tenants.js';
import { logActivity } from '../../lib/activity.js';
import { cacheGet, cacheSet, cacheSetNX } from '../../lib/cache.js';
import { HttpError, NotFoundError } from '../../lib/errors.js';
import { localDate } from '../../lib/local-day.js';
import { searchPlan } from '../../lib/planning/search.js';
import { streetsThrough } from '../../lib/routing/travel.js';
import { broadcastToTenant } from '../../lib/ws/index.js';
import { recordMeteredUsage } from '../billing/service.js';
import { transitionRouteStatus } from '../routes/service.js';
import { loadDay, pinsKey, versionOf, type Day, type DaySettings } from './day.js';

const TWO_DAYS = 2 * 24 * 3600;

export async function getDay(tenantId: string, date?: string): Promise<DayBoard> {
  const { board } = await loadDay(tenantId, date);
  // Orders that came from a shop system or a file may still need their address looked up.
  if (board.lost.length > 0) lookUpPlaces(tenantId);
  return board;
}

/**
 * Finds a van for every open order of the day. What has a van stays there,
 * unless the stops may be rearranged. Nothing is saved. For two minutes the
 * same day gives the same plan, so that what somebody was shown before the
 * yes is what they get.
 */
export async function findPlan(tenantId: string, { board }: Day, { maxStops, rearrange = false }: Pick<PlanDayInput, 'maxStops' | 'rearrange'> = {}): Promise<Plan> {
  const { problem, version, pinned } = board;
  const day = createHash('sha1').update(JSON.stringify([version, pinned, problem.jobs, problem.vans.map((v) => [v.id, v.shift[1], v.capacity]), maxStops, rearrange])).digest('hex');
  const key = `plan:found:${tenantId}:${day}`;
  const known = await cacheGet<Plan>(key);
  if (known) return known;
  const again = planAgain({ ...board, problem: { ...problem, vans: problem.vans.map((v) => ({ ...v, maxStops })) } }, rearrange);
  const found = again.finish(await searchPlan(again.problem));
  await cacheSet(key, found, 120);
  return found;
}

/** Gives every open order a van and saves draft routes. */
export async function planDay(tenantId: string, input: PlanDayInput, userId?: string): Promise<{ board: DayBoard; saved: DayPlan }> {
  const day = await loadDay(tenantId, input.date);
  const { problem, pinned, date } = day.board;
  if (problem.jobs.length === 0 || problem.vans.length === 0) return { board: day.board, saved: day.board };
  await meter(tenantId, date);
  const next = await findPlan(tenantId, day, input);
  const saved = await writePlan(tenantId, day, next, pinned);

  await logActivity({
    tenantId, userId, action: 'day_planned', entityType: 'dispatch',
    metadata: { date, stops: problem.jobs.length - next.left.length, left: next.left.length },
  });
  return { board: day.board, saved };
}

export async function savePlan(tenantId: string, input: SavePlanInput): Promise<DayPlan> {
  const day = await loadDay(tenantId, input.date);
  if (day.board.version !== input.version) throw stale();
  const { problem } = day.board;
  const ids = Object.values(input.routes).flat();
  const jobs = new Set(problem.jobs.map((j) => j.id));
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'An order is on two vans');
  if (Object.keys(input.routes).some((v) => !problem.vans.some((x) => x.id === v)) || ids.some((id) => !jobs.has(id))) throw stale();
  const plan: Plan = {
    routes: Object.fromEntries(problem.vans.map((v) => [v.id, input.routes[v.id] ?? []])),
    left: problem.jobs.map((j) => j.id).filter((id) => !ids.includes(id)),
  };
  return writePlan(tenantId, day, plan, input.pinned.filter((id) => ids.includes(id)));
}

/** Drafts become planned routes, which their drivers see. */
export async function sendOut(tenantId: string, date?: string, userId?: string): Promise<DayPlan> {
  const day = await loadDay(tenantId, date);
  const drafts = day.routes.filter((r) => r.status === 'draft' && r.driverId);
  await Promise.all(drafts.map((r) => transitionRouteStatus(tenantId, r.id, 'planned', userId)));
  await logActivity({ tenantId, userId, action: 'routes_sent_out', entityType: 'dispatch', metadata: { date: day.board.date, routes: drafts.length } });
  return planOf(await changedDay(tenantId, day.board.date));
}

/** Other hours for one van on one day. A van that does not work at all gives its stops back. */
export async function setVanDay(tenantId: string, driverId: string, works: VanDay, date?: string): Promise<DayBoard> {
  const [driver] = await db.select({ id: drivers.id }).from(drivers).where(and(eq(drivers.id, driverId), eq(drivers.tenantId, tenantId))).limit(1);
  if (!driver) throw new NotFoundError('Driver not found');
  const day = await loadDay(tenantId, date);
  const stops = day.board.plan.routes[driverId] ?? [];
  if (works === 'off' && stops.length > 0) {
    await writePlan(tenantId, day, stops.reduce((p, id) => moveJob(p, id, null), day.board.plan), day.board.pinned);
  }
  await setWorks(tenantId, driverId, day.board.date, works);
  return changedDay(tenantId, day.board.date);
}

export async function setWorks(tenantId: string, driverId: string, date: string, works: VanDay): Promise<void> {
  const entry = `${date} ${driverId}`;
  const past = localDate(new Date(Date.now() - 2 * 864e5), 'UTC');
  await changeSettings(tenantId, (s) => ({
    ...s,
    vanDays: Object.fromEntries([...Object.entries(s.vanDays ?? {}).filter(([e]) => e !== entry && e > past), ...(works === 'usual' ? [] : [[entry, works] as const])]),
  }));
}

export async function setUpDays(tenantId: string, input: DaySetupInput, date?: string): Promise<DayBoard> {
  await changeSettings(tenantId, (s) => ({ ...s, ...input }));
  return getDay(tenantId, date);
}

const planOf = ({ version, plan, pinned, sent, geometry }: DayBoard): DayPlan => ({ version, plan, pinned, sent, geometry });

async function changeSettings(tenantId: string, change: (s: DaySettings) => DaySettings) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, tenantId)).for('update');
    await tx.update(tenants).set({ settings: change((row?.settings ?? {}) as DaySettings), updatedAt: new Date() }).where(eq(tenants.id, tenantId));
  });
}

/** Planning counts once a day, however often it is done again. Demo workspaces are free. */
async function meter(tenantId: string, date: string) {
  const [tenant] = await db.select({ isDemo: tenants.isDemo }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (tenant?.isDemo || !(await cacheSetNX(`plan:metered:${tenantId}:${date}`, 1, TWO_DAYS))) return;
  const { allowed, reason } = await recordMeteredUsage(tenantId, 'aiDispatches');
  if (!allowed) throw new HttpError(402, reason ?? 'No plans left this month');
}

const stale = () => new HttpError(409, 'The plan has changed meanwhile. Here is the new one.');

/** The day as it is now, told to every open board. */
async function changedDay(tenantId: string, date: string): Promise<DayBoard> {
  const day = await getDay(tenantId, date);
  broadcastToTenant(tenantId, 'dispatch:changed', { date, version: day.version });
  return day;
}

/** Makes the routes of the day look like `plan`. */
export async function writePlan(tenantId: string, day: Day, plan: Plan, pinned: string[]): Promise<DayPlan> {
  const { board } = day;
  const { problem, stops, start, date } = board;
  const origin = Date.parse(board.origin);
  const at = (seconds: number) => new Date(origin + seconds * 1000);
  const touched = problem.vans.filter((v) => plan.routes[v.id].join() !== board.plan.routes[v.id].join());
  const home: [number, number] = [start.at[1], start.at[0]];
  const lines = new Map(await Promise.all(touched.map(async (v) => {
    const ids = plan.routes[v.id];
    const line = ids.length && board.streets
      ? await streetsThrough([home, ...ids.map((id): [number, number] => [stops[id].at[1], stops[id].at[0]]), home])
      : null;
    return [v.id, line] as const;
  })));
  const label = new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const onBoard = new Set(problem.jobs.map((j) => j.id));

  // Few and large statements: a plan of 300 stops would otherwise take longer to save than to find.
  await db.transaction(async (tx) => {
    // Two dispatchers at one time: the second waits here, and then sees that the plan is another.
    // The routes are held too, so that no driver starts one while its stops change.
    await tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, tenantId)).for('update');
    const ids = day.routes.map((r) => r.id);
    const live = ids.length ? await tx.select({ id: routes.id, status: routes.status }).from(routes).where(inArray(routes.id, ids)).for('update') : [];
    const members = ids.length
      ? await tx.select({ id: orders.id, routeId: orders.routeId, status: orders.status }).from(orders).where(inArray(orders.routeId, ids))
        .orderBy(orders.stopSequence, orders.timeWindowStart, orders.createdAt, orders.id)
      : [];
    const before = versionOf(day.routes.map((r) => ({
      id: r.id, status: live.find((x) => x.id === r.id)?.status ?? 'gone',
      orderIds: members.filter((o) => o.routeId === r.id && (o.status === 'received' || o.status === 'assigned')).map((o) => o.id),
    })));
    if (before !== board.version) throw stale();

    // Orders the board does not show, such as those without a position, stay in their route.
    const kept = (routeId: string) => members.filter((o) => o.routeId === routeId && !onBoard.has(o.id)).length;
    const target = new Map<string, string>();
    const made: (typeof routes.$inferInsert)[] = [];
    const updates: Promise<unknown>[] = [];
    for (const van of touched) {
      const stopIds = plan.routes[van.id];
      if (stopIds.length === 0) continue;
      const known = day.routes.find((r) => r.driverId === van.id);
      const t = timeRoute(problem, van.id, stopIds);
      const line = lines.get(van.id);
      const values = {
        depotAddress: { street: start.label }, depotLat: String(start.at[1]), depotLng: String(start.at[0]),
        plannedStartAt: at(t.depart), plannedEndAt: at(t.back),
        totalStops: stopIds.length + (known ? kept(known.id) : 0),
        totalDistance: (t.driveMeters / 1000).toFixed(2), totalDuration: Math.round((t.back - t.depart) / 60),
        waypoints: line ? [line] : [],
        optimizationNotes: board.streets ? null : 'Times are approximate: the street router did not answer.',
        updatedAt: new Date(),
      };
      const id = known?.id ?? randomUUID();
      target.set(van.id, id);
      if (known) updates.push(tx.update(routes).set(values).where(eq(routes.id, id)));
      else made.push({ ...values, id, tenantId, driverId: van.id, vehicleId: day.vehicleOf.get(van.id), name: `${board.vans[van.id].name}, ${label}` });
    }
    if (made.length) await tx.insert(routes).values(made);
    await Promise.all(updates);

    const freed = plan.left.filter((id) => touched.some((v) => board.plan.routes[v.id].includes(id)));
    if (freed.length) {
      await tx.update(orders).set({ routeId: null, stopSequence: null, status: 'received', updatedAt: new Date() })
        .where(and(inArray(orders.id, freed), eq(orders.tenantId, tenantId)));
    }
    const placed = [...target].flatMap(([van, routeId]) => plan.routes[van].map((id, i) => sql`(${id}::uuid, ${routeId}::uuid, ${i + 1}::int)`));
    if (placed.length) {
      await tx.execute(sql`update orders set route_id = p.route, stop_sequence = p.seq, status = 'assigned', updated_at = now()
        from (values ${sql.join(placed, sql`, `)}) as p(id, route, seq) where orders.id = p.id and orders.tenant_id = ${tenantId}`);
    }

    // A route without stops is no route. One that a driver saw is called off, a draft just goes.
    const moved = new Set([...freed, ...[...target.keys()].flatMap((v) => plan.routes[v])]);
    const filled = new Set(target.values());
    const empty = day.routes.filter((r) => !filled.has(r.id) && members.every((o) => o.routeId !== r.id || moved.has(o.id)));
    const emptyIds = (status: string) => empty.filter((r) => r.status === status).map((r) => r.id);
    if (emptyIds('planned').length) await tx.update(routes).set({ status: 'cancelled', totalStops: 0, updatedAt: new Date() }).where(inArray(routes.id, emptyIds('planned')));
    if (emptyIds('draft').length) await tx.delete(routes).where(inArray(routes.id, emptyIds('draft')));
    // A route without a driver may have lost only some of its orders to the vans.
    for (const r of day.routes) {
      if (filled.has(r.id) || empty.includes(r)) continue;
      const rest = members.filter((o) => o.routeId === r.id && !moved.has(o.id)).length;
      if (rest !== r.totalStops) await tx.update(routes).set({ totalStops: rest }).where(eq(routes.id, r.id));
    }
  });

  await cacheSet(pinsKey(tenantId, date), pinned, TWO_DAYS);
  return planOf(await changedDay(tenantId, date));
}

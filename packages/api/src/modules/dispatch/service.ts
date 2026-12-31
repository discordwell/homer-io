import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { DaySetupInput, PlanDayInput, SavePlanInput } from '@homer-io/shared';
import { moveJob, timePlan, timeRoute, vanOf, type DayBoard, type DayPlan, type Plan } from '@homer-io/shared/planning';
import { db } from '../../lib/db/index.js';
import { drivers } from '../../lib/db/schema/drivers.js';
import { orders } from '../../lib/db/schema/orders.js';
import { routes } from '../../lib/db/schema/routes.js';
import { tenants } from '../../lib/db/schema/tenants.js';
import { logActivity } from '../../lib/activity.js';
import { cacheSet, cacheSetNX } from '../../lib/cache.js';
import { HttpError, NotFoundError } from '../../lib/errors.js';
import { searchPlan } from '../../lib/planning/search.js';
import { streetsThrough } from '../../lib/routing/travel.js';
import { broadcastToTenant } from '../../lib/ws/index.js';
import { recordMeteredUsage } from '../billing/service.js';
import { transitionRouteStatus } from '../routes/service.js';
import { loadDay, pinsKey, versionOf, type Day, type DaySettings } from './day.js';

const TWO_DAYS = 2 * 24 * 3600;

export async function getDay(tenantId: string, date?: string): Promise<DayBoard> {
  return (await loadDay(tenantId, date)).board;
}

/** Finds the best plan for all open orders of the day and saves it as draft routes. */
export async function planDay(tenantId: string, input: PlanDayInput, userId?: string): Promise<{ board: DayBoard; saved: DayPlan }> {
  const day = await loadDay(tenantId, input.date);
  const { problem, plan, pinned, sent, date } = day.board;
  if (problem.jobs.length === 0 || problem.vans.length === 0) return { board: day.board, saved: day.board };
  await meter(tenantId, date);

  // What a driver already sees stays on that van; so does what was placed by hand.
  const stay = new Map([...pinned, ...sent.flatMap((v) => plan.routes[v])].map((id) => [id, vanOf(plan, id) ?? undefined]));
  const next = await searchPlan({
    ...problem,
    jobs: problem.jobs.map((j) => ({ ...j, pinnedTo: stay.get(j.id) })),
    vans: problem.vans.map((v) => ({ ...v, maxStops: input.maxStops })),
  });
  const saved = await write(tenantId, day, next, pinned);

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
  return write(tenantId, day, plan, input.pinned.filter((id) => ids.includes(id)));
}

/** Drafts become planned routes, which their drivers see. */
export async function sendOut(tenantId: string, date?: string, userId?: string): Promise<DayPlan> {
  const day = await loadDay(tenantId, date);
  const drafts = day.routes.filter((r) => r.status === 'draft' && r.driverId);
  await Promise.all(drafts.map((r) => transitionRouteStatus(tenantId, r.id, 'planned', userId)));
  await logActivity({ tenantId, userId, action: 'routes_sent_out', entityType: 'dispatch', metadata: { date: day.board.date, routes: drafts.length } });
  return planOf(await changedDay(tenantId, day.board.date));
}

/** A van that does not work gives its stops back, and stays home until switched on again. */
export async function setVanOff(tenantId: string, driverId: string, off: boolean, date?: string): Promise<DayBoard> {
  const [driver] = await db.select({ id: drivers.id }).from(drivers).where(and(eq(drivers.id, driverId), eq(drivers.tenantId, tenantId))).limit(1);
  if (!driver) throw new NotFoundError('Driver not found');
  const day = await loadDay(tenantId, date);
  const stops = day.board.plan.routes[driverId] ?? [];
  if (off && stops.length > 0) {
    await write(tenantId, day, stops.reduce((p, id) => moveJob(p, id, null), day.board.plan), day.board.pinned);
  }
  await changeSettings(tenantId, (s) => ({ ...s, off: [...(s.off ?? []).filter((id) => id !== driverId), ...(off ? [driverId] : [])] }));
  return changedDay(tenantId, day.board.date);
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

/** What the copilot and the command line say about a plan. */
export function planInWords({ board, saved }: { board: DayBoard; saved: DayPlan }) {
  const clock = (t: number) => `${Math.floor(t / 3600) % 24}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}`;
  const times = timePlan(board.problem, saved.plan).filter((t) => t.stops.length > 0);
  return {
    date: board.date,
    vans: times.map((t) => ({
      driver: board.vans[t.vanId].name, stops: t.stops.length, leaves: clock(t.depart), back: clock(t.back),
      km: Math.round(t.driveMeters / 1000), customersLate: t.lateStops,
    })),
    withoutVan: saved.plan.left.map((id) => board.stops[id].name),
    withoutPosition: board.lost.map((o) => o.name),
    message: board.problem.vans.length === 0 ? 'No van works today.'
      : board.problem.jobs.length === 0 ? 'No open orders.'
        : 'Saved as drafts. Drivers see their route when it is sent out.',
  };
}

/** Makes the routes of the day look like `plan`. */
async function write(tenantId: string, day: Day, plan: Plan, pinned: string[]): Promise<DayPlan> {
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
  const routeIds = day.routes.map((r) => r.id);

  await db.transaction(async (tx) => {
    // Two dispatchers at one time: the second waits here, and then sees that the plan is another.
    await tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, tenantId)).for('update');
    const live = routeIds.length ? await tx.select().from(routes).where(inArray(routes.id, routeIds)) : [];
    const members = routeIds.length
      ? await tx.select({ id: orders.id, routeId: orders.routeId }).from(orders)
        .where(and(inArray(orders.routeId, routeIds), inArray(orders.status, ['received', 'assigned']))).orderBy(orders.stopSequence, orders.timeWindowStart, orders.createdAt, orders.id)
      : [];
    const before = versionOf(day.routes.map((r) => ({
      id: r.id, status: live.find((x) => x.id === r.id)?.status ?? 'gone', orderIds: members.filter((o) => o.routeId === r.id).map((o) => o.id),
    })));
    if (before !== board.version) throw stale();

    for (const van of touched) {
      const ids = plan.routes[van.id];
      const mine = day.routes.filter((r) => r.driverId === van.id);
      if (ids.length === 0) {
        await free(tx, tenantId, board.plan.routes[van.id].filter((id) => plan.left.includes(id)));
        continue;
      }
      const t = timeRoute(problem, van.id, ids);
      const values = {
        depotAddress: { street: start.label }, depotLat: String(start.at[1]), depotLng: String(start.at[0]),
        plannedStartAt: at(t.depart), plannedEndAt: at(t.back),
        totalDistance: (t.driveMeters / 1000).toFixed(2), totalDuration: Math.round((t.back - t.depart) / 60),
        waypoints: lines.get(van.id) ? [lines.get(van.id)] : [],
        optimizationNotes: board.streets ? null : 'Times are approximate: the street router did not answer.',
        updatedAt: new Date(),
      };
      let routeId = mine[0]?.id;
      if (routeId) {
        await tx.update(routes).set(values).where(eq(routes.id, routeId));
      } else {
        const [driver] = await tx.select({ vehicleId: drivers.currentVehicleId }).from(drivers).where(eq(drivers.id, van.id));
        const [row] = await tx.insert(routes).values({
          ...values, tenantId, driverId: van.id, vehicleId: driver?.vehicleId,
          name: `${board.vans[van.id].name}, ${new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}`,
        }).returning();
        routeId = row.id;
        day.routes.push(row);
      }
      await free(tx, tenantId, board.plan.routes[van.id].filter((id) => plan.left.includes(id)));
      const placed = sql`(values ${sql.join(ids.map((id, i) => sql`(${id}::uuid, ${i + 1}::int)`), sql`, `)}) as p(id, seq)`;
      await tx.execute(sql`update orders set route_id = ${routeId}, stop_sequence = p.seq, status = 'assigned', updated_at = now() from ${placed} where orders.id = p.id and orders.tenant_id = ${tenantId}`);
    }

    // A route without stops is no route. One that a driver saw is called off, a draft just goes.
    const all = day.routes.map((r) => r.id);
    if (all.length) {
      const counts = await tx.select({ routeId: orders.routeId, stops: sql<number>`count(*)::int` }).from(orders).where(inArray(orders.routeId, all)).groupBy(orders.routeId);
      for (const r of day.routes) {
        const total = counts.find((c) => c.routeId === r.id)?.stops ?? 0;
        if (total !== r.totalStops) await tx.update(routes).set({ totalStops: total }).where(eq(routes.id, r.id));
      }
      const full = counts.flatMap((c) => c.routeId ?? []);
      const empty = and(inArray(routes.id, all), full.length ? notInArray(routes.id, full) : undefined);
      await tx.update(routes).set({ status: 'cancelled', updatedAt: new Date() }).where(and(empty, eq(routes.status, 'planned')));
      await tx.delete(routes).where(and(empty, eq(routes.status, 'draft')));
    }
  });

  await cacheSet(pinsKey(tenantId, date), pinned, TWO_DAYS);
  return planOf(await changedDay(tenantId, date));
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function free(tx: Tx, tenantId: string, orderIds: string[]) {
  if (orderIds.length === 0) return;
  await tx.update(orders).set({ routeId: null, stopSequence: null, status: 'received', updatedAt: new Date() })
    .where(and(inArray(orders.id, orderIds), eq(orders.tenantId, tenantId)));
}

import { randomUUID } from 'crypto';
import { and, eq, inArray, notInArray, or } from 'drizzle-orm';
import { db } from '../db/index.js';
import { drivers } from '../db/schema/drivers.js';
import { orders } from '../db/schema/orders.js';
import { routes } from '../db/schema/routes.js';
import { tenants } from '../db/schema/tenants.js';
import { cacheGet, cacheGetAndDelete, cacheSet } from '../cache.js';
import { logActivity } from '../activity.js';
import type { DaySettings } from '../../modules/dispatch/day.js';

/**
 * Takes back what was done from words. Before a change the rows of the open
 * day are remembered, after it those that differ are kept for a while, and
 * undo puts them back. So a new tool needs no undo of its own. What has been
 * delivered since stays delivered.
 */
const TTL = 15 * 60;
const key = (tenantId: string, id: string) => `ask:undo:${tenantId}:${id}`;
const latestKey = (tenantId: string) => `ask:undo:latest:${tenantId}`;

const ENDED = ['delivered', 'failed', 'returned'] as const;
const hasEnded = (o: { status: string }) => (ENDED as readonly string[]).includes(o.status);

type RouteRow = typeof routes.$inferSelect;

const orderPart = {
  id: orders.id, status: orders.status, routeId: orders.routeId, stopSequence: orders.stopSequence, completedAt: orders.completedAt,
  failureReason: orders.failureReason, failureCategory: orders.failureCategory, timeWindowStart: orders.timeWindowStart, timeWindowEnd: orders.timeWindowEnd,
};
type OrderPart = { [K in keyof typeof orderPart]: (typeof orders.$inferSelect)[K] };

/** `vanDays`: who works when, where it differs from the usual day. */
export interface Before { orders: OrderPart[]; routes: RouteRow[]; vanDays: NonNullable<DaySettings['vanDays']> }

export interface Undoable {
  id: string;
  /** What was done: "Theo is off, Jonas takes over". */
  summary: string;
  at: number;
}

interface Undo extends Undoable {
  /** Only what the change touched, as it was. */
  before: Before;
  /** Orders this change itself ended, and routes it sent, called off or removed. All else that ended or left since was a driver. */
  ended: string[];
  turned: string[];
}

const vanDaysOf = (settings: unknown) => (settings as DaySettings | null)?.vanDays ?? {};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The ids a tool was called with. They count as touched also when the diff alone could not tell who did it. */
export function named(input: Record<string, unknown>): string[] {
  return [input.orderId, input.orderIds, input.routeId].flat().filter((v): v is string => typeof v === 'string');
}

export async function remember(tenantId: string, input: Record<string, unknown>): Promise<Before> {
  const ids = named(input);
  const [list, rounds, [tenant]] = await Promise.all([
    db.select(orderPart).from(orders).where(and(eq(orders.tenantId, tenantId), or(notInArray(orders.status, [...ENDED]), ids.length ? inArray(orders.id, ids) : undefined))),
    db.select().from(routes).where(and(eq(routes.tenantId, tenantId), or(notInArray(routes.status, ['completed', 'cancelled']), ids.length ? inArray(routes.id, ids) : undefined))),
    db.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, tenantId)),
  ]);
  return { orders: list, routes: rounds, vanDays: vanDaysOf(tenant.settings) };
}

/** Keeps what a change has touched. Null when it touched nothing. */
export async function keepUndo(tenantId: string, before: Before, input: Record<string, unknown>, summary: string): Promise<Undoable | null> {
  const after = await remember(tenantId, { orderIds: [...named(input), ...before.orders.map((o) => o.id)], routeId: before.routes.map((r) => r.id) });
  const ids = named(input);
  const orderNow = new Map(after.orders.map((o) => [o.id, o]));
  const routeNow = new Map(after.routes.map((r) => [r.id, r]));
  // Drivers go on meanwhile: a stop they end or a round they start is not ours. Another van or place in the round is.
  const touched = before.orders.filter((o) => {
    const now = orderNow.get(o.id);
    return now && (now.routeId !== o.routeId || now.stopSequence !== o.stopSequence || (ids.includes(o.id) && now.status !== o.status));
  });
  const rounds = new Set(touched.flatMap((o) => (o.routeId ? [o.routeId] : [])));
  const sent = before.routes.filter((r) => r.status === 'draft' && routeNow.get(r.id) && routeNow.get(r.id)!.status !== 'draft');
  for (const r of sent) rounds.add(r.id);
  if (touched.length === 0 && rounds.size === 0 && same(before.vanDays, after.vanDays)) return null;

  const missing = [...rounds].filter((id) => !before.routes.some((r) => r.id === id));
  const older = missing.length ? await db.select().from(routes).where(inArray(routes.id, missing)) : [];
  const undo: Undo = {
    id: randomUUID(), summary, at: Date.now(),
    ended: touched.filter((o) => !hasEnded(o) && hasEnded(orderNow.get(o.id)!)).map((o) => o.id),
    turned: before.routes.filter((r) => rounds.has(r.id) && routeNow.get(r.id)?.status !== r.status).map((r) => r.id),
    before: { orders: touched, routes: [...before.routes.filter((r) => rounds.has(r.id)), ...older], vanDays: before.vanDays },
  };
  await cacheSet(key(tenantId, undo.id), undo, TTL);
  await cacheSet(latestKey(tenantId), undo.id, TTL);
  return { id: undo.id, summary, at: undo.at };
}

/** The last change, when it can still be taken back. */
export async function latestUndo(tenantId: string): Promise<Undoable | null> {
  const id = await cacheGet<string>(latestKey(tenantId));
  const undo = id && await cacheGet<Undo>(key(tenantId, id));
  return undo ? { id: undo.id, summary: undo.summary, at: undo.at } : null;
}

const date = (v: Date | string | null) => (v === null ? null : new Date(v));

/** Dates come out of the cache as text. */
function routeRow(r: RouteRow): RouteRow {
  return {
    ...r, plannedStartAt: date(r.plannedStartAt), plannedEndAt: date(r.plannedEndAt), actualStartAt: date(r.actualStartAt), actualEndAt: date(r.actualEndAt),
    createdAt: new Date(r.createdAt), updatedAt: new Date(),
  };
}

export interface Undone { summary: string; /** Delivered in the meantime, so they stay with whoever brought them. */ stays: number }

/** Null when it is too late or was done already. */
export async function takeBack(tenantId: string, id: string, userId?: string): Promise<Undone | null> {
  const undo = await cacheGetAndDelete<Undo>(key(tenantId, id));
  if (!undo) return null;
  const { before } = undo;

  const stays = await db.transaction(async (tx) => {
    const ids = before.orders.map((o) => o.id);
    const current = ids.length ? await tx.select(orderPart).from(orders).where(inArray(orders.id, ids)).for('update') : [];
    const back = before.orders.filter((o) => {
      const now = current.find((c) => c.id === o.id);
      return now && (!hasEnded(now) || hasEnded(o) || undo.ended.includes(o.id));
    });

    for (const row of before.routes) {
      const { id: routeId, status, actualStartAt, actualEndAt, ...plan } = routeRow(row);
      const turned = undo.turned.includes(routeId) && { status, actualStartAt, actualEndAt };
      await tx.insert(routes).values({ id: routeId, status, actualStartAt, actualEndAt, ...plan }).onConflictDoUpdate({ target: routes.id, set: { ...plan, ...turned } });
    }
    const out = before.routes.length ? (await tx.select({ id: routes.id }).from(routes).where(and(inArray(routes.id, before.routes.map((r) => r.id)), eq(routes.status, 'in_progress')))).map((r) => r.id) : [];
    for (const o of back) {
      const { id: orderId, ...values } = o;
      // On a round that has left since, a planned stop is on its way.
      const status = o.status === 'assigned' && o.routeId && out.includes(o.routeId) ? 'in_transit' : o.status;
      await tx.update(orders).set({
        ...values, status, completedAt: date(o.completedAt), timeWindowStart: date(o.timeWindowStart), timeWindowEnd: date(o.timeWindowEnd), updatedAt: new Date(),
      }).where(eq(orders.id, orderId));
    }

    // Count again on every round this touched, and end those with nobody left to visit.
    const rounds = [...new Set([...before.routes.map((r) => r.id), ...current.flatMap((o) => (o.routeId ? [o.routeId] : []))])];
    const rows = rounds.length ? await tx.select({ id: routes.id, status: routes.status, driverId: routes.driverId }).from(routes).where(inArray(routes.id, rounds)) : [];
    const members = rounds.length ? await tx.select({ routeId: orders.routeId, status: orders.status }).from(orders).where(inArray(orders.routeId, rounds)) : [];
    for (const round of rows) {
      const on = members.filter((m) => m.routeId === round.id);
      const ended = on.filter(hasEnded).length;
      if (on.length === 0 && round.status === 'draft') { await tx.delete(routes).where(eq(routes.id, round.id)); continue; }
      const over = on.length === 0 ? 'cancelled' as const : ended === on.length && round.status === 'in_progress' ? 'completed' as const : undefined;
      const known = before.routes.some((r) => r.id === round.id);
      await tx.update(routes).set({ totalStops: on.length, completedStops: ended, ...(over && { status: over }), ...(!known && { waypoints: [] }), updatedAt: new Date() }).where(eq(routes.id, round.id));
    }

    const crew = [...new Set(rows.flatMap((r) => (r.driverId ? [r.driverId] : [])))];
    if (crew.length) {
      const running = (await tx.select({ driverId: routes.driverId }).from(routes).where(and(inArray(routes.driverId, crew), eq(routes.status, 'in_progress')))).map((r) => r.driverId);
      const drives = crew.filter((d) => running.includes(d));
      const rests = crew.filter((d) => !running.includes(d));
      if (drives.length) await tx.update(drivers).set({ status: 'on_route' }).where(inArray(drivers.id, drives));
      if (rests.length) await tx.update(drivers).set({ status: 'available' }).where(and(inArray(drivers.id, rests), eq(drivers.status, 'on_route')));
    }

    const [tenant] = await tx.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, tenantId)).for('update');
    if (!same(vanDaysOf(tenant.settings), before.vanDays)) {
      await tx.update(tenants).set({ settings: { ...(tenant.settings as object), vanDays: before.vanDays } }).where(eq(tenants.id, tenantId));
    }
    return before.orders.length - back.length;
  });

  const { ordersChanged } = await import('../../modules/orders/places.js');
  ordersChanged(tenantId);
  await logActivity({ tenantId, userId, action: 'ai_mutation_undone', entityType: 'ai', entityId: id, metadata: { summary: undo.summary, stays } });
  return { summary: undo.summary, stays };
}

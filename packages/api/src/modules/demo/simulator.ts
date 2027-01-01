import { and, eq, inArray, isNotNull, max, notInArray } from 'drizzle-orm';
import { db } from '../../lib/db/index.js';
import { drivers } from '../../lib/db/schema/drivers.js';
import { orders } from '../../lib/db/schema/orders.js';
import { routes } from '../../lib/db/schema/routes.js';
import { tenants } from '../../lib/db/schema/tenants.js';
import { logger } from '../../lib/logger.js';
import { onVisit } from '../../lib/presence.js';
import { checkIsDemo } from '../../plugins/auth.js';
import { completeStop, transitionRouteStatus } from '../routes/service.js';
import { updateDriverLocation } from '../tracking/service.js';
import { followsPhone } from './phone.js';
import { depotOf, pointAlong, shiftDay, startDay } from './day.js';
import { metersBetween, streetTrip, type LngLat, type Trip } from './streets.js';

/**
 * Drives the vans of demo workspaces, through the same calls a driver's phone
 * makes. What a van does next is read from the database, so a restart only
 * loses the seconds it has stood at a door. Nothing runs while nobody looks.
 */
const TICK_MS = 4000;
/** A bit faster than life. */
const SPEED = 2.5;
const AT_THE_DOOR_MS = [22_000, 45_000] as const;
const LOADING_MS = [6_000, 12_000] as const;
const NOBODY_HOME = 0.08;
const PARKED_PING_MS = 60_000;
const LOOKED_AWAY_MS = 4 * 60_000;
const HALF_HOUR = 30 * 60_000;
const AT_SHOP_M = 120;

const between = ([low, high]: readonly [number, number]) => low + Math.random() * (high - low);

type Doing =
  | { is: 'driving'; to: string; trip: Trip; driven: number }
  | { is: 'waiting'; to: string; until: number };

interface Workspace {
  lookedAt: number;
  shop: LngLat | null;
  doing: Map<string, Doing>;
  pinged: Map<string, number>;
  busy: boolean;
}

const awake = new Map<string, Workspace>();
const waking = new Map<string, Promise<void>>();
const real = new Set<string>();
let timer: NodeJS.Timeout | null = null;

export function startDemoSimulator(): void {
  onVisit((tenantId) => {
    if (real.has(tenantId)) return;
    const workspace = awake.get(tenantId);
    if (workspace) { workspace.lookedAt = Date.now(); return; }
    let going = waking.get(tenantId);
    if (!going) {
      going = wake(tenantId)
        .catch((err) => logger.error({ err, tenantId }, '[demo] could not wake the workspace'))
        .finally(() => waking.delete(tenantId));
      waking.set(tenantId, going);
    }
    return going;
  });
}

export function stopDemoSimulator(): void {
  if (timer) clearInterval(timer);
  timer = null;
  awake.clear();
}

async function wake(tenantId: string): Promise<void> {
  if (!await checkIsDemo(tenantId)) { real.add(tenantId); return; }
  // Time stands still while nobody looks. The last position says since when.
  const [{ last }] = await db.select({ last: max(drivers.lastLocationAt) }).from(drivers).where(eq(drivers.tenantId, tenantId));
  const slept = last ? Math.floor((Date.now() - last.getTime()) / HALF_HOUR) * HALF_HOUR : 0;
  if (slept > 0) {
    await shiftDay(tenantId, slept);
    await startDay(tenantId);
  }
  const [tenant] = await db.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const shop = depotOf(tenant?.settings);
  awake.set(tenantId, { lookedAt: Date.now(), shop: shop && [shop.lng, shop.lat], doing: new Map(), pinged: new Map(), busy: false });
  timer ??= setInterval(tick, TICK_MS);
}

function tick(): void {
  for (const [tenantId, workspace] of awake) {
    if (Date.now() - workspace.lookedAt > LOOKED_AWAY_MS) { awake.delete(tenantId); continue; }
    if (workspace.busy) continue;
    workspace.busy = true;
    drive(tenantId, workspace)
      .catch((err) => logger.error({ err, tenantId }, '[demo] tick failed'))
      .finally(() => { workspace.busy = false; });
  }
  if (awake.size === 0 && timer) { clearInterval(timer); timer = null; }
}

async function drive(tenantId: string, workspace: Workspace): Promise<void> {
  const [team, work] = await Promise.all([
    db.select({ id: drivers.id, lat: drivers.currentLat, lng: drivers.currentLng }).from(drivers)
      .where(eq(drivers.tenantId, tenantId)),
    db.select({ id: routes.id, driverId: routes.driverId, status: routes.status }).from(routes)
      .where(and(eq(routes.tenantId, tenantId), isNotNull(routes.driverId), inArray(routes.status, ['planned', 'in_progress'])))
      .orderBy(routes.plannedStartAt, routes.createdAt),
  ]);
  const running = work.filter((r) => r.status === 'in_progress');
  const stops = running.length === 0 ? [] : await db
    .select({ id: orders.id, routeId: orders.routeId, lat: orders.deliveryLat, lng: orders.deliveryLng })
    .from(orders)
    .where(and(eq(orders.tenantId, tenantId), inArray(orders.routeId, running.map((r) => r.id)), notInArray(orders.status, ['delivered', 'failed', 'returned'])))
    .orderBy(orders.stopSequence);

  await Promise.all(team.map(async (driver) => {
    if (await followsPhone(driver.id)) { workspace.doing.delete(driver.id); return; }
    // A new driver begins at the shop.
    const at: LngLat | null = driver.lat && driver.lng ? [Number(driver.lng), Number(driver.lat)] : workspace.shop;
    if (!at) return;
    const route = running.find((r) => r.driverId === driver.id);
    if (route) {
      const next = stops.find((s) => s.routeId === route.id);
      if (!next) { await transitionRouteStatus(tenantId, route.id, 'completed'); return; }
      if (!next.lat || !next.lng) { await completeStop(tenantId, route.id, next.id, { status: 'failed', failureReason: 'Address not found' }); return; }
      const there = await goTo(tenantId, workspace, driver.id, next.id, at, [Number(next.lng), Number(next.lat)], AT_THE_DOOR_MS);
      if (there) {
        await completeStop(tenantId, route.id, next.id, Math.random() < NOBODY_HOME ? { status: 'failed', failureReason: 'Nobody home' } : { status: 'delivered' });
      }
      return;
    }
    const planned = work.find((r) => r.driverId === driver.id);
    const { shop } = workspace;
    if (planned) {
      const loaded = await goTo(tenantId, workspace, driver.id, planned.id, at, shop ?? at, LOADING_MS);
      if (loaded) await transitionRouteStatus(tenantId, planned.id, 'in_progress');
    } else if (shop && metersBetween(at, shop) > AT_SHOP_M) {
      await goTo(tenantId, workspace, driver.id, 'shop', at, shop, [0, 0]);
    } else if (Date.now() - (workspace.pinged.get(driver.id) ?? 0) > PARKED_PING_MS) {
      await report(tenantId, workspace, driver.id, at, 0);
    }
  }));
}

/** One step on the way to a place. True once the van is there and has waited. */
async function goTo(tenantId: string, workspace: Workspace, driverId: string, to: string, at: LngLat, place: LngLat, wait: readonly [number, number]): Promise<boolean> {
  let doing = workspace.doing.get(driverId);
  if (doing?.to !== to) {
    doing = metersBetween(at, place) < AT_SHOP_M / 2
      ? { is: 'waiting', to, until: Date.now() + between(wait) }
      : { is: 'driving', to, trip: await streetTrip(at, place), driven: 0 };
    workspace.doing.set(driverId, doing);
  }
  if (doing.is === 'waiting') {
    if (Date.now() < doing.until) return false;
    workspace.doing.delete(driverId);
    return true;
  }
  const { trip } = doing;
  doing.driven += (trip.meters / Math.max(1, trip.seconds)) * SPEED * (TICK_MS / 1000);
  const arrived = doing.driven >= trip.meters;
  const { at: position, heading } = pointAlong(trip.line, doing.driven);
  await report(tenantId, workspace, driverId, position, arrived ? 0 : trip.meters / Math.max(1, trip.seconds), heading);
  if (arrived) workspace.doing.set(driverId, { is: 'waiting', to, until: Date.now() + between(wait) });
  return false;
}

async function report(tenantId: string, workspace: Workspace, driverId: string, [lng, lat]: LngLat, speed: number, heading?: number): Promise<void> {
  workspace.pinged.set(driverId, Date.now());
  await updateDriverLocation(tenantId, driverId, { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), speed, heading });
}

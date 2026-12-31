import { eq, and, or, gte, lte, inArray, isNull, asc } from 'drizzle-orm';
import { haversineDistance, type DriverDay, type DriverRoute, type DriverStop, type LngLatPair } from '@homer-io/shared';
import { db } from '../../lib/db/index.js';
import { tenants } from '../../lib/db/schema/tenants.js';
import { routes } from '../../lib/db/schema/routes.js';
import { orders } from '../../lib/db/schema/orders.js';
import { drivers } from '../../lib/db/schema/drivers.js';
import { orgSettings } from '../../lib/db/schema/settings.js';
import { findDriverByUserId } from '../tracking/service.js';
import { transitionRouteStatus } from '../routes/service.js';
import { NotFoundError } from '../../lib/errors.js';
import { logActivity } from '../../lib/activity.js';
import { tapTime } from '../../lib/tap-time.js';

const HOUR_MS = 3_600_000;

/**
 * Everything the driver's phone shows for the day, in one answer it can keep:
 * the running route, the planned ones around today, and those just finished.
 * Only what the driver needs, since it stays on the phone.
 */
export async function getDay(tenantId: string, userId: string): Promise<DriverDay> {
  const driverId = await findDriverByUserId(tenantId, userId);
  if (!driverId) throw new NotFoundError('No driver profile linked to this user');

  const now = Date.now();
  const mine = await db.select().from(routes)
    .where(and(eq(routes.tenantId, tenantId), eq(routes.driverId, driverId), or(
      eq(routes.status, 'in_progress'),
      and(eq(routes.status, 'planned'), or(isNull(routes.plannedStartAt), and(
        gte(routes.plannedStartAt, new Date(now - 24 * HOUR_MS)), lte(routes.plannedStartAt, new Date(now + 36 * HOUR_MS))))),
      and(eq(routes.status, 'completed'), gte(routes.actualEndAt, new Date(now - 16 * HOUR_MS))),
    )))
    .orderBy(asc(routes.plannedStartAt), asc(routes.createdAt));
  if (mine.length === 0) return { routes: [] };

  const [stops, [tenant], [{ color }]] = await Promise.all([
    db.select().from(orders)
      .where(and(eq(orders.tenantId, tenantId), inArray(orders.routeId, mine.map((r) => r.id))))
      .orderBy(asc(orders.stopSequence), asc(orders.createdAt)),
    db.select({ settings: tenants.settings, units: orgSettings.units }).from(tenants)
      .leftJoin(orgSettings, eq(orgSettings.tenantId, tenants.id))
      .where(eq(tenants.id, tenantId)).limit(1),
    db.select({ color: drivers.color }).from(drivers).where(eq(drivers.id, driverId)),
  ]);
  const { enabledFeatures = [] } = (tenant?.settings ?? {}) as { enabledFeatures?: string[] };
  const show = {
    healthData: !enabledFeatures.includes('hipaa_display'),
    weightUnit: tenant?.units === 'metric' ? 'kg' : 'lb',
  };

  return {
    routes: mine.map((route): DriverRoute => {
      const home = lngLat(route.depotLng, route.depotLat);
      const own = stops.filter((s) => s.routeId === route.id && s.status !== 'returned').map((s) => toStop(s, show));
      return {
        id: route.id,
        name: route.name,
        color,
        state: route.status === 'in_progress' ? 'running' : route.status === 'completed' ? 'done' : 'planned',
        startAt: route.plannedStartAt?.toISOString() ?? null,
        firstAt: firstAt(route.plannedStartAt, home, own[0]),
        startedAt: route.actualStartAt?.toISOString() ?? null,
        endedAt: route.actualEndAt?.toISOString() ?? null,
        home,
        stops: own,
      };
    }),
  };
}

function toStop(order: typeof orders.$inferSelect, show: { healthData: boolean; weightUnit: string }): DriverStop {
  const address = (order.deliveryAddress ?? {}) as { street?: string; city?: string; zip?: string };
  const weight = Number(order.weight ?? 0);
  const due = Number(order.cashAmount ?? 0) - Number(order.cashCollected ?? 0);
  return {
    id: order.id,
    name: order.recipientName,
    phone: order.recipientPhone,
    street: address.street ?? '',
    town: [address.city, address.zip].filter(Boolean).join(' '),
    at: lngLat(order.deliveryLng, order.deliveryLat),
    from: order.timeWindowStart?.toISOString() ?? null,
    until: order.timeWindowEnd?.toISOString() ?? null,
    parcels: order.packageCount,
    weight: weight > 0 ? `${Math.max(1, Math.round(weight))} ${show.weightUnit}` : null,
    extras: [
      order.isColdChain && 'Keep cold',
      (order.crewSize ?? 1) > 1 && `${order.crewSize} people`,
      order.assemblyRequired && 'Assemble there',
      order.haulAway && 'Take the old one back',
      due > 0 && `Collect $${due.toFixed(2)}`,
    ].filter((line) => typeof line === 'string'),
    note: show.healthData ? order.notes : order.hipaaSafeNotes,
    needsPhoto: order.requiresPhoto,
    needsSignature: order.requiresSignature,
    state: order.status === 'delivered' || order.status === 'failed' ? order.status : 'open',
    doneAt: order.completedAt?.toISOString() ?? null,
    reason: order.failureReason,
  };
}

function lngLat(lng: string | null, lat: string | null): LngLatPair | null {
  return lng && lat ? [Number(lng), Number(lat)] : null;
}

/** A guess good enough for "first at 09:10": city driving in a straight line and a third more. */
function firstAt(start: Date | null, home: LngLatPair | null, first?: DriverStop): string | null {
  if (!start || !first) return first?.from ?? null;
  const km = home && first.at ? haversineDistance(home[1], home[0], first.at[1], first.at[0]) * 1.33 : 0;
  const arrive = new Date(start.getTime() + (km / 30) * HOUR_MS).toISOString();
  return first.from && first.from > arrive ? first.from : arrive;
}

/**
 * The driver sets off. Repeating it is fine: the phone sends again when it
 * lost the answer, or the office started the route meanwhile.
 */
export async function startRoute(tenantId: string, userId: string, routeId: string, startedAt?: string) {
  const driverId = await findDriverByUserId(tenantId, userId);
  if (!driverId) throw new NotFoundError('No driver profile linked to this user');
  const [route] = await db.select({ status: routes.status, startedAt: routes.actualStartAt }).from(routes)
    .where(and(eq(routes.id, routeId), eq(routes.tenantId, tenantId), eq(routes.driverId, driverId)))
    .limit(1);
  if (!route) throw new NotFoundError('This route is not yours');
  const at = tapTime(startedAt);
  if (route.status !== 'in_progress' && route.status !== 'completed') {
    await transitionRouteStatus(tenantId, routeId, 'in_progress', userId, at);
  } else if (startedAt && route.startedAt && at < route.startedAt) {
    await db.update(routes).set({ actualStartAt: at }).where(eq(routes.id, routeId)); // the office was later than the driver
  }
  return { success: true };
}

/**
 * Get the current in-progress route for a driver, with ordered stops.
 */
export async function getCurrentRoute(tenantId: string, userId: string) {
  const driverId = await findDriverByUserId(tenantId, userId);
  if (!driverId) throw new NotFoundError('No driver profile linked to this user');

  const [route] = await db
    .select()
    .from(routes)
    .where(
      and(
        eq(routes.tenantId, tenantId),
        eq(routes.driverId, driverId),
        eq(routes.status, 'in_progress'),
      ),
    )
    .limit(1);

  if (!route) return null;

  // Fetch ordered stops (orders on this route)
  const stops = await db
    .select()
    .from(orders)
    .where(and(eq(orders.routeId, route.id), eq(orders.tenantId, tenantId)))
    .orderBy(orders.stopSequence);

  // HIPAA-safe display: strip PHI from notes when hipaa_display feature is enabled
  const [tenant] = await db.select({ settings: tenants.settings })
    .from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const tenantSettings = (tenant?.settings ?? {}) as Record<string, unknown>;
  const features = (tenantSettings.enabledFeatures ?? []) as string[];

  const sanitizedStops = features.includes('hipaa_display')
    ? stops.map(stop => ({
        ...stop,
        notes: stop.hipaaSafeNotes || 'Delivery', // Replace PHI notes with safe version
      }))
    : stops;

  return { ...route, orders: sanitizedStops };
}

/**
 * Get upcoming planned routes for a driver.
 */
export async function getUpcomingRoutes(tenantId: string, userId: string) {
  const driverId = await findDriverByUserId(tenantId, userId);
  if (!driverId) throw new NotFoundError('No driver profile linked to this user');

  const planned = await db
    .select()
    .from(routes)
    .where(
      and(
        eq(routes.tenantId, tenantId),
        eq(routes.driverId, driverId),
        eq(routes.status, 'planned'),
      ),
    )
    .orderBy(routes.plannedStartAt);

  return planned;
}

/**
 * Update the driver's availability status.
 */
export async function updateDriverStatus(
  tenantId: string,
  userId: string,
  status: 'available' | 'offline' | 'on_break',
) {
  const driverId = await findDriverByUserId(tenantId, userId);
  if (!driverId) throw new NotFoundError('No driver profile linked to this user');

  await db
    .update(drivers)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(drivers.id, driverId), eq(drivers.tenantId, tenantId)));

  logActivity({ tenantId, action: 'driver_status_updated', entityType: 'driver', metadata: { newStatus: status } });

  return { success: true, status };
}

/**
 * Get driver profile details for the current user.
 */
export async function getDriverProfile(tenantId: string, userId: string) {
  const [driver] = await db
    .select()
    .from(drivers)
    .where(and(eq(drivers.tenantId, tenantId), eq(drivers.userId, userId)))
    .limit(1);

  if (!driver) throw new NotFoundError('No driver profile linked to this user');
  return driver;
}

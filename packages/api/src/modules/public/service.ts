import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { Branding, EtaResponse, TrackingData, TrackingWish } from '@homer-io/shared';
import { db } from '../../lib/db/index.js';
import { orders } from '../../lib/db/schema/orders.js';
import { routes } from '../../lib/db/schema/routes.js';
import { drivers } from '../../lib/db/schema/drivers.js';
import { tenants } from '../../lib/db/schema/tenants.js';
import { users } from '../../lib/db/schema/users.js';
import { orgSettings } from '../../lib/db/schema/settings.js';
import { notifications } from '../../lib/db/schema/notifications.js';
import { proofOfDelivery } from '../../lib/db/schema/proof-of-delivery.js';
import { HttpError, NotFoundError } from '../../lib/errors.js';
import { cacheGet, cacheSet } from '../../lib/cache.js';
import { visit } from '../../lib/presence.js';
import { getWay } from '../../lib/routing/osrm.js';
import { broadcastToTenant } from '../../lib/ws/index.js';
import { calculateRouteETAs } from '../eta/service.js';
import { podLink } from '../pod/service.js';
import { buildTracking, firstName, isUnderWay, notesWithWish, wishWords, type TrackingFacts } from './tracking-data.js';

/** Many phones watch one van: the arrival times of a route are worked out once per this many seconds. */
const ROUTE_CACHE_SECONDS = 10;

export async function getPublicTracking(orderId: string): Promise<TrackingData> {
  return buildTracking(await loadFacts(orderId), new Date());
}

async function loadFacts(orderId: string): Promise<TrackingFacts> {
  const [row] = await db
    .select({
      order: orders,
      route: { status: routes.status, plannedStartAt: routes.plannedStartAt },
      driver: { name: drivers.name, lat: drivers.currentLat, lng: drivers.currentLng, seenAt: drivers.lastLocationAt },
      tenant: { name: tenants.name, industry: tenants.industry, timezone: tenants.timezone },
      settings: { branding: orgSettings.branding, timezone: orgSettings.timezone },
    })
    .from(orders)
    .innerJoin(tenants, eq(tenants.id, orders.tenantId))
    .leftJoin(orgSettings, eq(orgSettings.tenantId, orders.tenantId))
    .leftJoin(routes, eq(routes.id, orders.routeId))
    .leftJoin(drivers, eq(drivers.id, routes.driverId))
    .where(eq(orders.id, orderId))
    .limit(1);
  if (!row) throw new NotFoundError('Order not found');

  const { order, route, tenant, settings } = row;
  void visit(order.tenantId);
  const branding = (settings?.branding ?? {}) as Branding;
  const driver = row.driver && {
    name: row.driver.name,
    seenAt: row.driver.seenAt,
    at: lngLat(row.driver.lng, row.driver.lat),
  };
  const underWay = isUnderWay(order, route);

  const [others, arrival, proof] = await Promise.all([
    underWay ? loadOthers(order) : [],
    underWay ? arrivalAt(order) : null,
    order.status === 'delivered' ? loadProof(order) : null,
  ]);
  const isNext = underWay && !others.some((o) => o.before && o.open);

  return {
    order,
    route,
    driver,
    others,
    arrival,
    proof,
    way: isNext && driver?.at ? await wayHome(order, driver.at) : null,
    industry: tenant.industry,
    timezone: settings?.timezone ?? tenant.timezone,
    shop: {
      name: branding.companyName || tenant.name,
      color: branding.primaryColor || null,
      phone: branding.phone || null,
      logoUrl: branding.logoUrl || null,
    },
  };
}

type Order = TrackingFacts['order'];

async function loadOthers(order: Order): Promise<TrackingFacts['others']> {
  const rows = await db
    .select({ status: orders.status, sequence: orders.stopSequence, lat: orders.deliveryLat, lng: orders.deliveryLng })
    .from(orders)
    .where(and(eq(orders.tenantId, order.tenantId), eq(orders.routeId, order.routeId!), ne(orders.id, order.id)));
  return rows.map((o) => ({
    at: lngLat(o.lng, o.lat),
    before: o.sequence !== null && order.stopSequence !== null && o.sequence < order.stopSequence,
    open: o.status === 'assigned' || o.status === 'in_transit',
  }));
}

async function arrivalAt(order: Order): Promise<Date | null> {
  const key = `track:eta:${order.routeId}`;
  let etas = await cacheGet<EtaResponse>(key);
  if (!etas) {
    etas = await calculateRouteETAs(order.routeId!, order.tenantId);
    await cacheSet(key, etas, ROUTE_CACHE_SECONDS);
  }
  const at = etas.stops.find((s) => s.orderId === order.id)?.etaTimestamp;
  return at ? new Date(at) : null;
}

/** The map is fine without the line, so a slow or missing street router costs nothing but the line. */
async function wayHome(order: Order, from: [number, number]): Promise<[number, number][] | null> {
  const home = lngLat(order.deliveryLng, order.deliveryLat);
  if (!home) return null;
  const wait = new Promise<null>((resolve) => setTimeout(resolve, 800, null));
  return Promise.race([getWay(from, home).catch(() => null), wait]);
}

async function loadProof(order: Order): Promise<TrackingFacts['proof']> {
  const [pod] = await db
    .select({ takenBy: proofOfDelivery.recipientNameSigned, notes: proofOfDelivery.notes, photos: proofOfDelivery.photoUrls })
    .from(proofOfDelivery)
    .where(eq(proofOfDelivery.orderId, order.id))
    .limit(1);
  return pod ? { takenBy: pod.takenBy, notes: pod.notes, photos: (pod.photos as string[]).map((path) => podLink(order.tenantId, path)) } : null;
}

function lngLat(lng: string | null, lat: string | null): [number, number] | null {
  return lng && lat ? [Number(lng), Number(lat)] : null;
}

/** Keeps what the customer asks of the driver, in the order's notes too, and tells the office. */
export async function saveWish(orderId: string, wish: TrackingWish): Promise<TrackingData> {
  const facts = await loadFacts(orderId);
  const { order } = facts;
  const now = buildTracking(facts, new Date());
  if (!now.canWrite) throw new HttpError(409, 'This delivery is already done');
  if (wish.place && !now.places.includes(wish.place)) throw new HttpError(422, 'Somebody has to be there for this one');

  const before = { place: order.customerPlace, note: order.customerNote };
  const after = { place: wish.place, note: wish.note || null };
  if (before.place === after.place && before.note === after.note) return now;

  await db.update(orders).set({
    customerPlace: after.place,
    customerNote: after.note,
    notes: notesWithWish(order.notes, before, after),
    hipaaSafeNotes: notesWithWish(order.hipaaSafeNotes, before, after),
    updatedAt: new Date(),
  }).where(eq(orders.id, orderId));

  await tellOffice(order, now.state.is === 'missed' ? `${order.recipientName} answered` : `Note from ${order.recipientName}`,
    wishWords(after) || 'Took the note back');
  return getPublicTracking(orderId);
}

export async function saveThanks(orderId: string, text: string): Promise<TrackingData> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order) throw new NotFoundError('Order not found');
  if (order.status !== 'delivered') throw new HttpError(409, 'Not delivered yet');
  // The first thanks stay: a second tap, or somebody else with the link, changes nothing.
  const [saved] = await db.update(orders).set({ customerThanks: text })
    .where(and(eq(orders.id, orderId), isNull(orders.customerThanks)))
    .returning({ id: orders.id });
  if (saved) await tellOffice(order, `${firstName(order.recipientName)} says thanks`, text, await driverUserOf(order));
  return getPublicTracking(orderId);
}

async function driverUserOf(order: Order): Promise<string | null> {
  if (!order.routeId) return null;
  const [driver] = await db.select({ userId: drivers.userId })
    .from(routes).innerJoin(drivers, eq(drivers.id, routes.driverId))
    .where(eq(routes.id, order.routeId)).limit(1);
  return driver?.userId ?? null;
}

/**
 * One unread message per order and person: a customer who changes the note five
 * times, or a stranger with the link, cannot fill the office's list.
 */
async function tellOffice(order: Order, title: string, body: string, alsoTo: string | null = null) {
  const { tenantId, id: orderId } = order;
  const people = await db.select({ id: users.id }).from(users).where(and(
    eq(users.tenantId, tenantId),
    eq(users.isActive, true),
    or(inArray(users.role, ['owner', 'admin', 'dispatcher']), alsoTo ? eq(users.id, alsoTo) : undefined),
  ));
  if (people.length === 0) return;

  await db.transaction(async (tx) => {
    await tx.delete(notifications).where(and(
      eq(notifications.tenantId, tenantId),
      isNull(notifications.readAt),
      eq(notifications.type, 'system'),
      sql`${notifications.data} @> ${JSON.stringify({ orderId, from: 'customer' })}::jsonb`,
    ));
    await tx.insert(notifications).values(people.map(({ id: userId }) => ({
      tenantId, userId, type: 'system' as const, title, body, data: { orderId, from: 'customer' },
    })));
  });
  broadcastToTenant(tenantId, 'notification:new', { type: 'system', title, body, orderId, timestamp: new Date().toISOString() });
}

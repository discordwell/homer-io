import { eq } from 'drizzle-orm';
import { getDefaultFeatures } from '@homer-io/shared';
import { db } from '../../lib/db/index.js';
import { drivers } from '../../lib/db/schema/drivers.js';
import { notificationTemplates } from '../../lib/db/schema/notification-templates.js';
import { orders } from '../../lib/db/schema/orders.js';
import { routes } from '../../lib/db/schema/routes.js';
import { orgSettings } from '../../lib/db/schema/settings.js';
import { tenants } from '../../lib/db/schema/tenants.js';
import { vehicles } from '../../lib/db/schema/vehicles.js';
import { dayOrigin, localDate } from '../../lib/local-day.js';
import type { GeneratedAddress } from '../../lib/geocoding.js';
import { startDay } from '../demo/day.js';
import { flowerItem, personName, phoneNumber } from '../demo/flower-orders.js';
import { placesNear, sfPlaces, sfShop } from '../demo/places.js';

const DRIVERS = ['Rosa Delgado', 'Theo Park', 'Amira Haddad', 'Jonas Weber', 'Keisha Bell'];

const TEMPLATES: Pick<typeof notificationTemplates.$inferInsert, 'trigger' | 'channel' | 'subject' | 'bodyTemplate' | 'recipientType'>[] = [
  { trigger: 'driver_en_route', channel: 'sms', bodyTemplate: 'Hi {{recipientName}}, something nice is on its way to you. See where it is: {{trackingUrl}}', recipientType: 'recipient' },
  { trigger: 'delivery_approaching', channel: 'sms', bodyTemplate: 'Almost there. Your delivery is around the corner.', recipientType: 'recipient' },
  { trigger: 'delivered', channel: 'sms', bodyTemplate: 'Hi {{senderName}}, your flowers for {{recipientName}} have arrived.', recipientType: 'sender' },
  { trigger: 'failed', channel: 'sms', bodyTemplate: 'We missed you today. Call us and we bring your delivery again.', recipientType: 'recipient' },
];

/** Fills a new demo workspace: a flower shop, its vans and drivers, 90 past days, and today at work. */
export async function seedDemoOrg(tenantId: string, near?: { lat?: number; lng?: number }): Promise<void> {
  let places = sfPlaces;
  let shop = sfShop;
  if (near?.lat != null && near.lng != null) {
    places = await placesNear(near.lat, near.lng);
    if (places !== sfPlaces) [shop, ...places] = places;
  }

  const [tenant] = await db.select({ name: tenants.name, settings: tenants.settings, timezone: tenants.timezone }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  await db.update(tenants).set({
    industry: 'florist',
    settings: {
      ...(tenant?.settings as object | undefined),
      enabledFeatures: getDefaultFeatures('florist'),
      depot: { label: shop.name, lat: shop.lat, lng: shop.lng },
    },
    updatedAt: new Date(),
  }).where(eq(tenants.id, tenantId));

  await db.insert(orgSettings).values({ tenantId, timezone: tenant?.timezone, branding: { companyName: tenant?.name, phone: '(415) 555-0100', primaryColor: '#D2453A' } }).onConflictDoNothing();

  const vans = await db.insert(vehicles).values(DRIVERS.map((_, i) => ({
    tenantId, name: `Van ${i + 1}`, type: 'van' as const, capacityCount: 30, capacityWeight: '900',
  }))).returning({ id: vehicles.id });

  const team = await db.insert(drivers).values(DRIVERS.map((name, i) => ({
    tenantId,
    name,
    email: `${name.toLowerCase().replace(' ', '.')}@example.com`,
    phone: `(415) 555-01${String(10 + i)}`,
    status: 'available' as const,
    currentVehicleId: vans[i].id,
    color: i,
    // Side by side in front of the shop.
    currentLat: String(shop.lat + 0.00006 * (i - 2)),
    currentLng: String(shop.lng + 0.0001 * (i - 2)),
    lastLocationAt: new Date(),
    createdAt: new Date(Date.now() + i),
  }))).returning({ id: drivers.id });

  await Promise.all([
    db.insert(notificationTemplates).values(TEMPLATES.map((t) => ({ ...t, tenantId, isActive: true }))),
    seedPastDays(tenantId, team.map((d) => d.id), vans.map((v) => v.id), places, shop, tenant?.timezone),
    startDay(tenantId),
  ]);
}

type Failure = 'not_home' | 'access_denied' | 'wrong_address' | 'refused' | 'other';
const FAILURES: [Failure, string, share: number][] = [
  ['not_home', 'Nobody home', 40], ['access_denied', 'Could not get in', 20], ['wrong_address', 'Wrong address', 15], ['refused', 'Did not want it', 10], ['other', 'Other', 15],
];

function pickFailure(random: number): [Failure, string] {
  let left = random * 100;
  const [category, reason] = FAILURES.find(([, , share]) => (left -= share) < 0) ?? FAILURES[4];
  return [category, reason];
}

/** The same past for every demo, so that the insights have something to find. */
function seededRandom(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

// One star, one solid, one new, one who struggles, one part-timer.
const PROFILES = [
  { success: 0.97, minutes: 12 },
  { success: 0.93, minutes: 15 },
  { success: 0.85, minutes: 18 },
  { success: 0.78, minutes: 20 },
  { success: 0.95, minutes: 13 },
];

const MINUTE = 60_000;
const HALF_HOUR = 30 * MINUTE;
const HOUR = 60 * MINUTE;

/** 90 days of about 700 orders. Volume grows, weekends are quiet, Tuesdays go wrong twice as often. */
export async function seedPastDays(tenantId: string, driverIds: string[], vehicleIds: string[], places: GeneratedAddress[], shop: GeneratedAddress, zone = 'America/Los_Angeles'): Promise<void> {
  const rand = seededRandom(42);
  const pastRoutes: (typeof routes.$inferInsert)[] = [];
  const pastOrders: (typeof orders.$inferInsert & { round: number })[] = [];
  const depotAddress = { street: shop.name, city: shop.city, state: shop.state, zip: shop.zip };

  for (let daysAgo = 90; daysAgo >= 1; daysAgo--) {
    const date = localDate(new Date(Date.now() - daysAgo * 24 * HOUR), zone);
    const midnight = dayOrigin(date, zone).getTime();
    const day = new Date(`${date}T12:00:00Z`).getUTCDay();
    const base = 5 + ((90 - daysAgo) / 90) * 10;
    const volume = Math.round(base * (day === 0 || day === 6 ? 0.4 : 1) + (rand() - 0.5) * 4);
    if (volume <= 0) continue;

    const rounds = Math.max(1, Math.min(3, Math.floor(volume / 5)));
    for (let r = 0; r < rounds; r++) {
      const who = (daysAgo * 3 + r) % driverIds.length;
      const profile = PROFILES[who % PROFILES.length];
      const stops = Math.min(Math.ceil(volume / rounds), 8);
      const start = midnight + (9 + r * 2) * HOUR + Math.floor(rand() * 30) * MINUTE;
      let clock = start;
      let delivered = 0;

      for (let i = 0; i < stops; i++) {
        const place = places[Math.floor(rand() * places.length)];
        clock += profile.minutes * (0.6 + rand() * 0.8) * MINUTE;
        const ok = rand() > (1 - profile.success) * (day === 2 ? 2 : 1);
        const failure = ok ? null : pickFailure(rand());
        const promised = rand() < 0.7;
        // One in twelve comes after the promised time.
        const end = rand() < 0.08 ? Math.floor((clock - 10 * MINUTE) / HALF_HOUR) * HALF_HOUR : Math.ceil((clock + rand() * 100 * MINUTE) / HALF_HOUR) * HALF_HOUR;
        if (ok) delivered++;
        pastOrders.push({
          round: pastRoutes.length,
          tenantId,
          recipientName: personName(),
          recipientPhone: phoneNumber(),
          deliveryAddress: { street: place.name, city: place.city, state: place.state, zip: place.zip },
          deliveryLat: String(place.lat),
          deliveryLng: String(place.lng),
          status: ok ? 'delivered' : 'failed',
          stopSequence: i + 1,
          createdAt: new Date(start - (1 + rand() * 3) * HOUR),
          completedAt: new Date(clock),
          failureCategory: failure?.[0] ?? null,
          failureReason: failure?.[1] ?? null,
          timeWindowStart: promised ? new Date(end - 2 * HOUR) : null,
          timeWindowEnd: promised ? new Date(end) : null,
          customFields: { item: flowerItem() },
        });
      }

      pastRoutes.push({
        tenantId,
        name: `${new Date(midnight).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: zone })}, round ${r + 1}`,
        status: 'completed',
        driverId: driverIds[who],
        vehicleId: vehicleIds[who % vehicleIds.length],
        depotAddress,
        depotLat: String(shop.lat),
        depotLng: String(shop.lng),
        totalStops: stops,
        completedStops: delivered,
        totalDuration: Math.round((clock - start) / MINUTE),
        totalDistance: (stops * (2 + rand() * 3)).toFixed(1),
        plannedStartAt: new Date(start),
        actualStartAt: new Date(start + Math.floor(rand() * 10) * MINUTE),
        actualEndAt: new Date(clock + 15 * MINUTE),
        createdAt: new Date(start - 30 * MINUTE),
      });
    }
  }

  const ids: string[] = [];
  for (let i = 0; i < pastRoutes.length; i += 100) {
    ids.push(...(await db.insert(routes).values(pastRoutes.slice(i, i + 100)).returning({ id: routes.id })).map((r) => r.id));
  }
  const rows = pastOrders.map(({ round, ...order }) => ({ ...order, routeId: ids[round] }));
  for (let i = 0; i < rows.length; i += 200) await db.insert(orders).values(rows.slice(i, i + 200));
}

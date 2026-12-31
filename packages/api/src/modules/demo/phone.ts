import { eq } from 'drizzle-orm';
import { cacheGet, cacheSet } from '../../lib/cache.js';
import { db } from '../../lib/db/index.js';
import { drivers } from '../../lib/db/schema/drivers.js';
import { checkIsDemo } from '../../plugins/auth.js';
import { metersBetween } from './streets.js';

/** A phone that stops telling where it is gives its van back after this long. */
const HOLDS_SECONDS = 120;
const NEARBY_M = 40_000;
const key = (driverId: string) => `demo:phone:${driverId}`;

/**
 * Whether the van of a demo driver follows the phone. It does while the phone
 * is somewhere near the shop; a visitor who opens a driver's link on a sofa in
 * another city only looks on, and the van goes on driving by itself.
 */
export async function phoneTakesOver(tenantId: string, driverId: string, at: { lat: number; lng: number }): Promise<boolean> {
  if (!await checkIsDemo(tenantId)) return true;
  const [driver] = await db.select({ lat: drivers.currentLat, lng: drivers.currentLng }).from(drivers).where(eq(drivers.id, driverId)).limit(1);
  if (driver?.lat && driver.lng && metersBetween([at.lng, at.lat], [Number(driver.lng), Number(driver.lat)]) > NEARBY_M) return false;
  await cacheSet(key(driverId), true, HOLDS_SECONDS);
  return true;
}

export const followsPhone = async (driverId: string): Promise<boolean> => (await cacheGet<boolean>(key(driverId))) === true;

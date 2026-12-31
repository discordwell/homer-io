import { createHash } from 'node:crypto';
import type { Travel } from '@homer-io/shared/planning';
import { cacheGet, cacheSet } from '../cache.js';
import { straightLeg } from '../geo.js';
import { trackFallback } from './index.js';
import { getDistanceMatrix, getRoute } from './osrm.js';

type LatLng = [lat: number, lng: number];

/** Whole seconds and meters between all places. `streets` is false when they are estimates. */
export async function travelBetween(places: LatLng[]): Promise<{ travel: Travel; streets: boolean }> {
  // Asking takes about a second for 300 places, and the same day is asked for again and again.
  const key = `travel:${createHash('sha1').update(places.join(';')).digest('hex')}`;
  const known = await cacheGet<Travel>(key);
  if (known) return { travel: known, streets: true };
  try {
    const { durations, distances } = await getDistanceMatrix(places);
    const travel = { seconds: durations.map((r) => r.map(Math.round)), meters: distances.map((r) => r.map(Math.round)) };
    await cacheSet(key, travel, 6 * 3600);
    return { travel, streets: true };
  } catch (err) {
    await trackFallback('travelBetween', err);
    const legs = places.map((a) => places.map((b) => straightLeg(a, b)));
    return { travel: { seconds: legs.map((r) => r.map((l) => l.seconds)), meters: legs.map((r) => r.map((l) => l.meters)) }, streets: false };
  }
}

/** The streets through these places as an encoded polyline, or null when no router answers. */
export async function streetsThrough(places: LatLng[]): Promise<string | null> {
  return getRoute(places).then((r) => r.geometry || null, () => null);
}

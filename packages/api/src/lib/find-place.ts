import { hashAddress } from '@homer-io/shared/address';
import type { Address } from '@homer-io/shared';
import { config } from '../config.js';
import { cacheGet, cacheSet } from './cache.js';
import { logger } from './logger.js';

export interface Place { lat: number; lng: number }

const DAY = 86_400;
const WAIT_MS = 4_000;

/**
 * Where an address is on the map, or null when nobody knows it. Asks the
 * geocoder of the US Census (no key, no quota for single addresses), or a
 * Nominatim named in GEOCODER, which knows the rest of the world. Only the
 * address leaves the house: no name, no order.
 */
export async function findPlace(address: Address): Promise<Place | null> {
  if (config.geocoder === 'off' || !address.street) return null;
  const key = `place:${hashAddress(address)}`;
  const known = await cacheGet<{ place: Place | null }>(key);
  if (known) return known.place;
  try {
    const place = await (config.geocoder === 'census' ? askCensus(address) : askNominatim(config.geocoder, address));
    await cacheSet(key, { place }, place ? 90 * DAY : DAY);
    return place;
  } catch (err) {
    // Not cached: the next look at the order asks again.
    logger.warn({ reason: err instanceof Error ? err.message : 'unknown' }, '[places] the geocoder did not answer');
    return null;
  }
}

/** "24 Oak St Apt 3" is found as "24 Oak St". */
const withoutUnit = (street: string) => street.replace(/[\s,]+(?:#|(?:apt|apartment|unit|suite|ste|floor|fl)\b).*$/i, '').trim();

async function getJson(url: URL): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(WAIT_MS), headers: { Accept: 'application/json', 'User-Agent': 'homer-delivery' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const pointOf = (lat: unknown, lng: unknown): Place | null => {
  const place = { lat: Number(lat), lng: Number(lng) };
  return Number.isFinite(place.lat) && Number.isFinite(place.lng) ? place : null;
};

async function askCensus({ street, city, state, zip, country }: Address): Promise<Place | null> {
  if (country && !/^(us|usa|united states)$/i.test(country)) return null;
  const url = new URL('https://geocoding.geo.census.gov/geocoder/locations/address');
  url.search = new URLSearchParams({ street: withoutUnit(street), city, state, zip, benchmark: 'Public_AR_Current', format: 'json' }).toString();
  const body = await getJson(url) as { result?: { addressMatches?: { coordinates?: { x: number; y: number } }[] } };
  const at = body.result?.addressMatches?.[0]?.coordinates;
  return at ? pointOf(at.y, at.x) : null;
}

async function askNominatim(base: string, { street, city, state, zip, country }: Address): Promise<Place | null> {
  const url = new URL('search', base.endsWith('/') ? base : `${base}/`);
  url.search = new URLSearchParams({ street: withoutUnit(street), city, state, postalcode: zip, country: country ?? 'US', format: 'jsonv2', limit: '1' }).toString();
  const [hit] = await getJson(url) as { lat?: string; lon?: string }[];
  return hit ? pointOf(hit.lat, hit.lon) : null;
}

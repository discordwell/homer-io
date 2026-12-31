import { config } from '../../config.js';
import { generateLocalAddresses, type GeneratedAddress } from '../../lib/geocoding.js';
import { SF_PLACES, SF_SHOP } from './sf-places.js';
import { metersBetween } from './streets.js';

const inSanFrancisco = ([name, zip, lat, lng]: typeof SF_SHOP): GeneratedAddress =>
  ({ name, lat, lng, city: 'San Francisco', state: 'CA', zip });

export const sfShop = inSanFrancisco(SF_SHOP);
export const sfPlaces = SF_PLACES.map(inSanFrancisco);

const TOWN_M = 25_000;
const OFF_STREET_M = 300;

/** Moves a point to the nearest street and takes that street's name. Null in the water, or where the router has no map. */
async function onStreet(place: GeneratedAddress): Promise<GeneratedAddress | null> {
  const res = await fetch(`${config.osrm.url}/nearest/v1/driving/${place.lng},${place.lat}`, { signal: AbortSignal.timeout(3000) });
  const { waypoints } = await res.json() as { waypoints?: { distance: number; name: string; location: [number, number] }[] };
  const street = waypoints?.[0];
  if (!street?.name || street.distance > OFF_STREET_M) return null;
  const number = place.name.split(' ')[0];
  return { ...place, name: `${number} ${street.name}`, lng: street.location[0], lat: street.location[1] };
}

/** Addresses to deliver to around a shop: a checked list in San Francisco, invented ones elsewhere. */
export async function placesNear(lat: number, lng: number): Promise<GeneratedAddress[]> {
  if (metersBetween([lng, lat], [sfShop.lng, sfShop.lat]) < TOWN_M) return sfPlaces;
  const invented = (await generateLocalAddresses(lat, lng, 80)).map((p) => ({ ...p, name: p.name.split(',')[0] }));
  const checked = config.osrm.url ? await Promise.all(invented.map(onStreet)).catch(() => []) : [];
  const onLand = checked.filter((p) => p !== null);
  return onLand.length >= 40 ? onLand : invented;
}

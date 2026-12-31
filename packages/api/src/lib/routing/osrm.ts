/**
 * OSRM HTTP client for distance/duration matrices and route computation.
 *
 * OSRM expects coordinates as lng,lat (not lat,lng).
 */

import { config } from '../../config.js';
import { straightLeg } from '../geo.js';

export interface DistanceMatrix {
  durations: number[][]; // seconds
  distances: number[][]; // meters
  /** Places outside the router's map; their rows and columns are estimates. */
  outside: number;
}

export interface RouteResult {
  distance: number; // meters
  duration: number; // seconds
  geometry: string; // polyline-encoded geometry
}

/** Rows per request. Asked for at the same time, 300 places take about a second. */
const ROWS = 50;
/** Farther than this from any street of the router's map, a place counts as outside it. */
const OFF_MAP_METERS = 1000;
const TIMEOUT_MS = 10_000;
const MAX_RETRIES = 1;

/**
 * Get N×N duration and distance matrix from OSRM.
 * @param coords - Array of [lat, lng] pairs (DB format)
 */
export async function getDistanceMatrix(
  coords: [number, number][],
): Promise<DistanceMatrix> {
  if (coords.length === 0) {
    return { durations: [], distances: [], outside: 0 };
  }

  const all = coords.map(([lat, lng]) => `${lng},${lat}`).join(';');
  const starts = Array.from({ length: Math.ceil(coords.length / ROWS) }, (_, i) => i * ROWS);
  const parts = await Promise.all(starts.map(async (from) => {
    const rows = coords.slice(from, from + ROWS).map((_, i) => from + i);
    const sources = coords.length > ROWS ? `&sources=${rows.join(';')}` : '';
    const data = await osrmFetch(`${config.osrm.url}/table/v1/driving/${all}?annotations=duration,distance${sources}`);
    if (data.code !== 'Ok') {
      throw new Error(`OSRM table error: ${data.code} ${data.message || ''}`);
    }
    return data;
  }));

  // The router puts every place on its nearest street, however far away: outside
  // its map all places land on the same corner, zero seconds apart.
  const off = parts.flatMap((p) => p.sources ?? []).map((s: { distance: number }) => s.distance > OFF_MAP_METERS);
  const durations: (number | null)[][] = parts.flatMap((p) => p.durations);
  const distances: (number | null)[][] = parts.flatMap((p) => p.distances);
  durations.forEach((row, i) => row.forEach((seconds, j) => {
    if (i === j || (seconds !== null && !off[i] && !off[j])) return;
    const leg = straightLeg(coords[i], coords[j]);
    durations[i][j] = leg.seconds;
    distances[i][j] = leg.meters;
  }));
  return { durations: durations as number[][], distances: distances as number[][], outside: off.filter(Boolean).length };
}

/**
 * Get a route through an ordered list of waypoints.
 * @param coords - Array of [lat, lng] pairs in visit order
 */
export async function getRoute(
  coords: [number, number][],
): Promise<RouteResult> {
  if (coords.length < 2) {
    return { distance: 0, duration: 0, geometry: '' };
  }

  const coordStr = coords.map(([lat, lng]) => `${lng},${lat}`).join(';');
  const url = `${config.osrm.url}/route/v1/driving/${coordStr}?overview=full&geometries=polyline`;

  const data = await osrmFetch(url);

  if (data.code !== 'Ok' || !data.routes?.[0]) {
    throw new Error(`OSRM route error: ${data.code} ${data.message || ''}`);
  }

  if ((data.waypoints ?? []).some((w: { distance: number }) => w.distance > OFF_MAP_METERS)) {
    throw new Error('OSRM route error: a stop is outside the map');
  }

  const route = data.routes[0];
  return {
    distance: route.distance,
    duration: route.duration,
    geometry: route.geometry,
  };
}

/** The streets from one place to another as [lng, lat] points, thinned out for drawing. */
export async function getWay(from: [number, number], to: [number, number]): Promise<[number, number][]> {
  const data = await osrmFetch(
    `${config.osrm.url}/route/v1/driving/${from.join()};${to.join()}?overview=simplified&geometries=geojson`,
  );
  return data.routes?.[0]?.geometry.coordinates ?? [];
}

/**
 * Check if the OSRM service is reachable.
 */
export async function isOsrmAvailable(): Promise<boolean> {
  try {
    const res = await fetch(config.osrm.url, {
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ---- Internal ----

async function osrmFetch(url: string, retryCount = 0): Promise<any> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (res.status >= 500 && retryCount < MAX_RETRIES) {
      return osrmFetch(url, retryCount + 1);
    }

    if (!res.ok) {
      throw new Error(`OSRM HTTP ${res.status}: ${res.statusText}`);
    }

    return res.json();
  } catch (err) {
    if (retryCount < MAX_RETRIES && err instanceof TypeError) {
      // Network error — retry once
      return osrmFetch(url, retryCount + 1);
    }
    throw err;
  }
}

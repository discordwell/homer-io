import { haversineDistance } from '@homer-io/shared';
import { decodePolyline } from '@homer-io/shared/planning';
import { config } from '../../config.js';
import { getDistanceMatrix, getRoute } from '../../lib/routing/osrm.js';
import { SF_PLACES, SF_SHOP } from './sf-places.js';
import { SF_STREETS } from './sf-streets.js';

/** [lng, lat], as on the map. */
export type LngLat = [number, number];

export interface Trip {
  line: LngLat[];
  /** Straight when no street is known. */
  streets: boolean;
  meters: number;
  seconds: number;
}

export const metersBetween = (a: LngLat, b: LngLat) => haversineDistance(a[1], a[0], b[1], b[0]) * 1000;

function lengthOf(line: LngLat[]): number {
  let sum = 0;
  for (let i = 1; i < line.length; i++) sum += metersBetween(line[i - 1], line[i]);
  return sum;
}

const TOWN_METERS_PER_SECOND = 7;
/** Farther than this from every known street means another town. */
const NEAR_M = 1500;

let routerDownUntil = 0;

/** The router answers anywhere, also outside its own map, with a trip somewhere else. */
async function routerTrip(from: LngLat, to: LngLat): Promise<Trip | null> {
  if (!config.osrm.url || Date.now() < routerDownUntil) return null;
  try {
    const { geometry, distance, duration } = await getRoute([[from[1], from[0]], [to[1], to[0]]]);
    const line = decodePolyline(geometry);
    if (line.length < 2 || metersBetween(line[0], from) > NEAR_M) return null;
    return { line, streets: true, meters: distance, seconds: duration };
  } catch {
    routerDownUntil = Date.now() + 60_000;
    return null;
  }
}

// ---- Without a router: the streets in sf-streets.ts ----

interface Street { from: number; to: number; seconds: number; line: LngLat[] }
let streets: Street[] | null = null;
let leaving: Street[][] = [];

function load(): Street[] {
  if (!streets) {
    streets = SF_STREETS.map(([from, to, seconds, line]) => ({ from, to, seconds, line: decodePolyline(line) }));
    leaving = [SF_SHOP, ...SF_PLACES].map((_, n) => streets!.filter((s) => s.from === n));
  }
  return streets;
}

/** Where a point joins the streets: at a place, or part of the way along a street. */
type Spot = { place: number } | { street: Street; index: number };

function spotNear(p: LngLat): Spot | null {
  let best = NEAR_M;
  let spot: Spot | null = null;
  for (const street of load()) {
    street.line.forEach((q, index) => {
      const d = metersBetween(p, q);
      if (d >= best) return;
      best = d;
      spot = index === 0 ? { place: street.from } : index === street.line.length - 1 ? { place: street.to } : { street, index };
    });
  }
  return spot;
}

const trees = new Map<number, Map<number, Street>>();

/** For each place, the last street of the quickest way there. */
function waysFrom(start: number): Map<number, Street> {
  const known = trees.get(start);
  if (known) return known;
  const cost = new Map([[start, 0]]);
  const last = new Map<number, Street>();
  const open = new Set([start]);
  while (open.size) {
    let at = -1;
    for (const n of open) if (at < 0 || cost.get(n)! < cost.get(at)!) at = n;
    open.delete(at);
    for (const s of leaving[at]) {
      const next = cost.get(at)! + s.seconds;
      if (next < (cost.get(s.to) ?? Infinity)) { cost.set(s.to, next); last.set(s.to, s); open.add(s.to); }
    }
  }
  trees.set(start, last);
  return last;
}

function quickest(from: number, to: number): Street[] {
  const last = waysFrom(from);
  const path: Street[] = [];
  for (let n = to; n !== from; n = path[0].from) path.unshift(last.get(n)!);
  return path;
}

function part(street: Street, first: number, last: number): Trip {
  const line = street.line.slice(first, last + 1);
  const meters = lengthOf(line);
  return { line, streets: true, meters, seconds: street.seconds * (meters / Math.max(1, lengthOf(street.line))) };
}

function join(parts: Trip[]): Trip {
  return {
    line: parts.flatMap((p) => p.line),
    streets: true,
    meters: parts.reduce((s, p) => s + p.meters, 0),
    seconds: parts.reduce((s, p) => s + p.seconds, 0),
  };
}

function fileTrip(a: Spot | null, b: Spot | null): Trip | null {
  if (!a || !b) return null;
  if ('street' in a && 'street' in b && a.street === b.street && a.index <= b.index) return part(a.street, a.index, b.index);
  const parts: Trip[] = [];
  if ('street' in a) parts.push(part(a.street, a.index, a.street.line.length - 1));
  const start = 'street' in a ? a.street.to : a.place;
  const end = 'street' in b ? b.street.from : b.place;
  for (const s of quickest(start, end)) parts.push({ line: s.line, streets: true, meters: lengthOf(s.line), seconds: s.seconds });
  if ('street' in b) parts.push(part(b.street, 0, b.index));
  return parts.length ? join(parts) : null;
}

function straightTrip(from: LngLat, to: LngLat): Trip {
  const meters = metersBetween(from, to);
  return { line: [from, to], streets: false, meters, seconds: (meters * 1.3) / TOWN_METERS_PER_SECOND };
}

/** The way from one point to the next: the router's, else the streets in the file, else a straight line. */
export async function streetTrip(from: LngLat, to: LngLat): Promise<Trip> {
  return (await routerTrip(from, to)) ?? fileTrip(spotNear(from), spotNear(to)) ?? straightTrip(from, to);
}

/** Seconds and meters between all points, for the planner. */
export async function travelBetween(points: LngLat[]): Promise<{ seconds: number[][]; meters: number[][] }> {
  if (points.length > 1 && await routerTrip(points[0], points[1])) {
    try {
      const { durations, distances } = await getDistanceMatrix(points.map(([lng, lat]) => [lat, lng]));
      return { seconds: durations, meters: distances };
    } catch { /* as if there were no router */ }
  }
  const spots = points.map(spotNear);
  const trips = points.map((a, i) => points.map((b, k) => (i === k ? null : fileTrip(spots[i], spots[k]) ?? straightTrip(a, b))));
  return {
    seconds: trips.map((row) => row.map((t) => t?.seconds ?? 0)),
    meters: trips.map((row) => row.map((t) => t?.meters ?? 0)),
  };
}

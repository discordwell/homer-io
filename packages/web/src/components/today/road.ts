import type { LngLat } from '../map/index.js';

/** Squared distance in degrees, good enough to compare places in one town. */
export const near = (a: LngLat, b: LngLat) => (a[0] - b[0]) ** 2 * 0.62 + (a[1] - b[1]) ** 2;

/** Around the vans on a phone, where the list covers the map's lower edge. */
export const PHONE_ROOM = { top: 40, bottom: 62, left: 34, right: 34 };
/** The streets still ahead of a van, and those behind it. */
export function splitLine(line: LngLat[], van: LngLat): [LngLat[], LngLat[]] {
  let at = 0;
  line.forEach((p, i) => { if (near(p, van) < near(line[at], van)) at = i; });
  return [[...line.slice(0, at + 1), van], [van, ...line.slice(at + 1)]];
}

export function headingOf([a, b]: LngLat[]): number | undefined {
  if (!a || !b) return undefined;
  return (Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 180) / Math.PI;
}

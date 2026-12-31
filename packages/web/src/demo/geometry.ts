import type { LngLat } from '../components/map/index.js';

export interface Path {
  points: LngLat[];
  /** Distance from the start at each point, in degrees of latitude. */
  along: number[];
}

const cache = new Map<string, Path>();

function decode(text: string): LngLat[] {
  const out: LngLat[] = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const next = () => {
    let shift = 0;
    let value = 0;
    let byte: number;
    do { byte = text.charCodeAt(i++) - 63; value |= (byte & 0x1f) << shift; shift += 5; } while (byte >= 0x20);
    return value & 1 ? ~(value >> 1) : value >> 1;
  };
  while (i < text.length) { lat += next(); lng += next(); out.push([lng / 1e5, lat / 1e5]); }
  return out;
}

export function pathOf(encoded: string): Path {
  let path = cache.get(encoded);
  if (!path) {
    const points = decode(encoded);
    const along = [0];
    for (let i = 1; i < points.length; i++) {
      const k = Math.cos((points[i][1] * Math.PI) / 180);
      along.push(along[i - 1] + Math.hypot((points[i][0] - points[i - 1][0]) * k, points[i][1] - points[i - 1][1]));
    }
    path = { points, along };
    cache.set(encoded, path);
  }
  return path;
}

/** Where on the path a van is after `share` (0..1) of it, where it looks, and what lies ahead. */
export function pointOn(path: Path, share: number): { at: LngLat; heading: number; index: number } {
  const { points, along } = path;
  if (points.length < 2) return { at: points[0] ?? [0, 0], heading: 0, index: 0 };
  const target = Math.max(0, Math.min(1, share)) * along[along.length - 1];
  let lo = 0;
  let hi = along.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (along[mid] <= target) lo = mid; else hi = mid; }
  const span = along[hi] - along[lo] || 1;
  const k = (target - along[lo]) / span;
  const [a, b] = [points[lo], points[hi]];
  const heading = (Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 180) / Math.PI;
  return { at: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], heading, index: lo };
}

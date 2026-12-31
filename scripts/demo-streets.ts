/**
 * Writes packages/api/src/modules/demo/sf-streets.ts: streets between the demo's
 * places, so that its vans follow real streets without a router.
 * Run again after a change to sf-places.ts, with OSRM up:
 *   OSRM_URL=http://localhost:5000 npx tsx scripts/demo-streets.ts
 */
import { writeFileSync } from 'node:fs';
import { decodePolyline } from '../packages/shared/src/planning/polyline.js';
import { encodePolyline } from '../packages/api/src/modules/demo/encode-polyline.js';
import { SF_PLACES, SF_SHOP } from '../packages/api/src/modules/demo/sf-places.js';

const OSRM = process.env.OSRM_URL || 'http://localhost:5000';
/** No trip through the file is longer than this many times the direct one. */
const STRETCH = 1.2;
const TOLERANCE_M = 6;

type Point = [number, number];
const nodes: Point[] = [SF_SHOP, ...SF_PLACES].map(([, , lat, lng]) => [lng, lat]);
// OSRM closes a kept connection after some requests, so ask again then.
const ask = async (path: string, again = 3): Promise<any> => {
  try { return await (await fetch(`${OSRM}/${path}`)).json(); }
  catch (err) { if (again === 0) throw err; return ask(path, again - 1); }
};

const { durations } = await ask(`table/v1/driving/${nodes.map((p) => p.join(',')).join(';')}?annotations=duration`) as { durations: number[][] };

const edges = new Map<number, [number, number][]>(nodes.map((_, i) => [i, []]));
function trip(from: number, to: number, limit: number): number {
  const best = new Map([[from, 0]]);
  const done = new Set<number>();
  for (;;) {
    let at = -1;
    for (const [n, s] of best) if (!done.has(n) && s <= limit && (at < 0 || s < best.get(at)!)) at = n;
    if (at < 0) return Infinity;
    if (at === to) return best.get(at)!;
    done.add(at);
    for (const [n, s] of edges.get(at)!) if (best.get(at)! + s < (best.get(n) ?? Infinity)) best.set(n, best.get(at)! + s);
  }
}
const pairs = nodes.flatMap((_, a) => nodes.map((__, b) => [a, b, durations[a][b]] as const)).filter(([a, b]) => a !== b).sort((x, y) => x[2] - y[2]);
for (const [a, b, s] of pairs) if (trip(a, b, s * STRETCH) > s * STRETCH) edges.get(a)!.push([b, s]);

/** Douglas-Peucker. */
function thin(line: Point[]): Point[] {
  if (line.length < 3) return line;
  const [a, b] = [line[0], line[line.length - 1]];
  const k = Math.cos((a[1] * Math.PI) / 180);
  const xy = (p: Point) => [(p[0] - a[0]) * 111320 * k, (p[1] - a[1]) * 111320];
  const [bx, by] = xy(b);
  const len = Math.hypot(bx, by);
  let far = 0;
  let at = 0;
  line.forEach((p, i) => {
    const [x, y] = xy(p);
    const off = len === 0 ? Math.hypot(x, y) : Math.abs(x * by - y * bx) / len;
    if (off > far) { far = off; at = i; }
  });
  return far <= TOLERANCE_M ? [a, b] : [...thin(line.slice(0, at + 1)).slice(0, -1), ...thin(line.slice(at))];
}

const rows: string[] = [];
for (const [a, list] of edges) {
  const lines = await Promise.all(list.map(async ([b, s]) => {
    const { routes } = await ask(`route/v1/driving/${nodes[a].join(',')};${nodes[b].join(',')}?overview=full&geometries=polyline`);
    return `  [${a}, ${b}, ${Math.round(s)}, ${JSON.stringify(encodePolyline(thin(decodePolyline(routes[0].geometry))))}],`;
  }));
  rows.push(...lines);
}
const file = new URL('../packages/api/src/modules/demo/sf-streets.ts', import.meta.url);
writeFileSync(file, `/** Made by scripts/demo-streets.ts from OpenStreetMap (ODbL). [from, to, seconds, polyline]; 0 is the shop, n is SF_PLACES[n - 1]. */
export const SF_STREETS: [from: number, to: number, seconds: number, line: string][] = [
${rows.join('\n')}
];
`);
console.log(`${rows.length} streets, ${Math.round(rows.join('\n').length / 1024)} KB`);

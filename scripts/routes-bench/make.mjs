// Makes test days on real San Francisco street times (needs a local OSRM on :5000).
// node make.mjs OUTDIR
import { writeFileSync, mkdirSync } from 'node:fs';
const out = process.argv[2];
mkdirSync(out, { recursive: true });
const OSRM = process.env.OSRM_URL || 'http://localhost:5000';
let a = 7;
const rand = () => { a = (a * 16807) % 2147483647; return a / 2147483647; };
const H = 3600;

async function table(pts) {
  const n = pts.length, step = 100;
  const seconds = pts.map(() => new Array(n)), meters = pts.map(() => new Array(n));
  const all = pts.map((p) => p.join(',')).join(';');
  for (let s = 0; s < n; s += step) {
    const src = Array.from({ length: Math.min(step, n - s) }, (_, i) => s + i);
    const r = await (await fetch(`${OSRM}/table/v1/driving/${all}?annotations=duration,distance&sources=${src.join(';')}`)).json();
    src.forEach((i, k) => { seconds[i] = r.durations[k].map(Math.round); meters[i] = r.distances[k].map(Math.round); });
  }
  return { seconds, meters };
}

for (const [n, vans] of [[20, 2], [50, 4], [100, 7], [300, 18]]) {
  const depot = [-122.4015, 37.7665];
  const pts = [depot];
  while (pts.length <= n) {
    const p = [-122.505 + rand() * 0.12, 37.712 + rand() * 0.092];
    const s = (await (await fetch(`${OSRM}/nearest/v1/driving/${p.join(',')}`)).json()).waypoints[0];
    if (s.distance < 120) pts.push(s.location);
  }
  const jobs = pts.slice(1).map((_, i) => {
    const promised = rand() < 0.5;
    const open = (9 + Math.floor(rand() * 7)) * H;
    return { id: `s${i}`, place: i + 1, service: (3 + Math.floor(rand() * 6)) * 60, ...(promised ? { window: [open, open + 2 * H] } : {}), load: { count: 1 + Math.floor(rand() * 3) } };
  });
  const need = jobs.reduce((s, j) => s + j.load.count, 0);
  const problem = {
    jobs, travel: await table(pts),
    vans: Array.from({ length: vans }, (_, i) => ({ id: `v${i}`, start: 0, end: 0, shift: [8.5 * H, 17.5 * H], capacity: { count: Math.ceil((need / vans) * 1.25) } })),
  };
  writeFileSync(`${out}/day-${n}.json`, JSON.stringify({ problem, points: pts }));
  console.log(n, 'stops', vans, 'vans');
}

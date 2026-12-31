// Writes the three invented shops of /demo with real street geometry.
// Needs an OSRM with San Francisco on OSRM_URL (default http://localhost:5000). Map data: OpenStreetMap (ODbL).
// node scripts/demo/build-days.mjs
import { writeFileSync } from 'node:fs';
import { shops } from './shops.mjs';

const OSRM = process.env.OSRM_URL || 'http://localhost:5000';
const OUT = process.env.OUT ? new URL(`file://${process.env.OUT}/`) : new URL('../../packages/web/src/demo/days/', import.meta.url);
/** Other numbers give other streets; these made the best days. */
const SEEDS = { flowers: 4773, furniture: 4963, pharmacy: 5153 };
/** Streets are fuller than the free-flow times OSRM knows. */
const TRAFFIC = 1.35;

const AREAS = {
  Mission: [-122.4185, 37.7585], 'Noe Valley': [-122.4322, 37.7502], Castro: [-122.4352, 37.7615], 'Hayes Valley': [-122.4262, 37.7762],
  'Lower Haight': [-122.4312, 37.7718], 'Cole Valley': [-122.4497, 37.7655], 'Pacific Heights': [-122.4352, 37.7925], Marina: [-122.4378, 37.8015],
  'Russian Hill': [-122.4189, 37.8005], 'North Beach': [-122.4092, 37.8012], 'Nob Hill': [-122.4149, 37.793], SoMa: [-122.4035, 37.7772],
  'Potrero Hill': [-122.4003, 37.7597], Dogpatch: [-122.3895, 37.7592], 'Bernal Heights': [-122.4152, 37.7412], 'Glen Park': [-122.4335, 37.735],
  Excelsior: [-122.4283, 37.7235], 'Inner Sunset': [-122.4655, 37.7622], 'Outer Sunset': [-122.4945, 37.7552], 'Inner Richmond': [-122.4643, 37.7805],
  'Outer Richmond': [-122.4918, 37.7785], 'West Portal': [-122.4662, 37.7395], Ingleside: [-122.4562, 37.7225], Bayview: [-122.3925, 37.7325],
  Portola: [-122.4082, 37.7272], Parkside: [-122.488, 37.7415], 'Forest Hill': [-122.4635, 37.7475], 'Lower Pacific Heights': [-122.439, 37.7852],
};

async function get(path) {
  const r = await fetch(`${OSRM}${path}`);
  const body = await r.json();
  if (body.code !== 'Ok') throw new Error(`${path.slice(0, 80)}: ${body.code}`);
  return body;
}

function randomFrom(seed) {
  let a = seed;
  return () => { a = (a * 48271) % 2147483647; return a / 2147483647; };
}

async function streetNear(area, rand) {
  const [lng, lat] = AREAS[area];
  for (let i = 0; i < 60; i++) {
    const at = [lng + (rand() - 0.5) * 0.011, lat + (rand() - 0.5) * 0.0085];
    const [w] = (await get(`/nearest/v1/driving/${at.join(',')}`)).waypoints;
    if (w.name && w.distance < 70 && !/freeway|skyway|highway|ramp|bridge|tunnel|alley|\d{3}/i.test(w.name)) {
      const street = w.name.replace('Street', 'St').replace('Avenue', 'Ave').replace('Boulevard', 'Blvd').replace('Drive', 'Dr').split(';')[0];
      return { at: w.location.map((x) => +x.toFixed(5)), street };
    }
  }
  throw new Error(`no street in ${area}`);
}

/** Drops points closer than ~5 m to the line between their neighbors. */
function thin(points) {
  if (points.length < 3) return points;
  const k = Math.cos((37.76 * Math.PI) / 180);
  const [a, b] = [points[0], points[points.length - 1]];
  const [dx, dy] = [(b[0] - a[0]) * k, b[1] - a[1]];
  const len = Math.hypot(dx, dy) || 1e-12;
  let far = 0, at = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = [(points[i][0] - a[0]) * k, points[i][1] - a[1]];
    const d = len < 1e-9 ? Math.hypot(px, py) : Math.abs(px * dy - py * dx) / len;
    if (d > far) { far = d; at = i; }
  }
  if (far < 0.000045) return [a, b];
  return [...thin(points.slice(0, at + 1)).slice(0, -1), ...thin(points.slice(at))];
}

function encode(points) {
  let out = '', px = 0, py = 0;
  const put = (v) => { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 0x20) { out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } out += String.fromCharCode(v + 63); };
  for (const [lng, lat] of points) { const y = Math.round(lat * 1e5), x = Math.round(lng * 1e5); put(y - py); put(x - px); py = y; px = x; }
  return out;
}

async function pool(tasks, size = 12) {
  const queue = tasks.entries();
  await Promise.all(Array.from({ length: size }, async () => { for (const [, task] of queue) await task(); }));
}

await Promise.all(Object.entries(shops).map(async ([kind, shop]) => {
  const rand = randomFrom(SEEDS[kind] + Number(process.env.SEED ?? 0));
  const home = (await get(`/nearest/v1/driving/${shop.at.join(',')}`)).waypoints[0].location.map((x) => +x.toFixed(5));
  const orders = [];
  for (const [i, o] of shop.orders.entries()) {
    const [name, area, item, extra = {}] = o;
    const { at, street } = await streetNear(area, rand);
    orders.push({ id: `${kind[0]}${i + 1}`, name, area, street: `${(1 + Math.floor(rand() * 28)) * 50 + Math.floor(rand() * 40)} ${street}`, at, item, ...extra });
  }
  const places = [home, ...orders.map((o) => o.at)];
  const all = places.map((p) => p.join(',')).join(';');
  const table = await get(`/table/v1/driving/${all}?annotations=duration,distance`);
  const paths = places.map(() => new Array(places.length).fill(''));
  await pool(places.flatMap((from, i) => places.map((to, j) => async () => {
    if (i === j) return;
    const r = await get(`/route/v1/driving/${from.join(',')};${to.join(',')}?overview=full&geometries=geojson`);
    paths[i][j] = encode(thin(r.routes[0].geometry.coordinates));
  })));
  const day = {
    kind, name: shop.name, at: home, street: shop.street, phone: shop.phone, vans: shop.vans, orders,
    seconds: table.durations.map((r) => r.map((x) => Math.round(x * TRAFFIC))),
    meters: table.distances.map((r) => r.map((x) => Math.round(x))),
    paths,
  };
  const text = JSON.stringify(day);
  writeFileSync(new URL(`${kind}.json`, OUT), text);
  console.log(kind, orders.length, 'orders', shop.vans.length, 'vans', Math.round(text.length / 1024), 'KB');
}));

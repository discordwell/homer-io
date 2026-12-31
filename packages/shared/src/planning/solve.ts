import { FAIRNESS, LATE_WEIGHT, SPARE, canCarry, dayWeight } from './timing.js';
import type { Plan, PlanProblem } from './types.js';

/**
 * Plans the day: which van takes which stop, and in which order.
 *
 * Slack Induction by String Removals (Christiaens & Vanden Berghe, 2020):
 * take a few neighboring strings of stops out, put each back at its cheapest
 * place, keep the result by simulated annealing. Load limits, needs and pins
 * always hold. Windows and shift ends may be broken at a high price, so a day
 * that is too full still gets a plan, with the late stops visible.
 */
export interface SolveOptions {
  /** Time to search. Longer is better; 1 s is plenty up to 100 stops. */
  ms?: number;
  /** Search a fixed number of rounds instead, for repeatable results. */
  rounds?: number;
  /** Begin from this plan instead of from nothing. */
  from?: Plan;
  /** 0 = least driving; higher spares the drivers' time and splits it more evenly over the vans. */
  fairness?: number;
  seed?: number;
}

/** A stop is left out only when it would be this late; a higher priority waits longer. */
const LEFT_OUT = LATE_WEIGHT * 2 * 3600;
const REMOVE_AVERAGE = 10;
const STRING_MAX = 10;
const BLINK = 0.01;

function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Route {
  jobs: number[];
  /** Service start per position. */
  start: number[];
  /** Seconds waited up to and at each position, if the van left with the shift. */
  waited: number[];
  /** How much later the van could leave for the sake of the stops up to each position, and from it on. */
  roomTo: number[];
  roomFrom: number[];
  load: [number, number, number];
  back: number;
  depart: number;
  cost: number;
}

export function solvePlan(problem: PlanProblem, options: SolveOptions = {}): Plan {
  const { ms = 1000, rounds, from, fairness = FAIRNESS, seed = 1 } = options;
  const { jobs, vans } = problem;
  const n = jobs.length;
  // One flat array: the inner loop reads it millions of times.
  const size = problem.travel.seconds.length;
  const T = new Float64Array(size * size);
  problem.travel.seconds.forEach((row, i) => T.set(row, i * size));
  const rand = random(seed);

  const place = jobs.map((j) => j.place);
  const service = jobs.map((j) => j.service);
  const open = jobs.map((j) => j.window?.[0] ?? -Infinity);
  const close = jobs.map((j) => j.window?.[1] ?? Infinity);
  const price = jobs.map((j) => LEFT_OUT * Math.max(0.1, j.priority ?? 1));
  const load = jobs.map((j) => [j.load?.weight ?? 0, j.load?.volume ?? 0, j.load?.count ?? 0]);
  const limit = vans.map((v) => [v.capacity?.weight || Infinity, v.capacity?.volume || Infinity, v.capacity?.count || Infinity]);
  const maxStops = vans.map((v) => v.maxStops || Infinity);
  const allowed = vans.map((v) => jobs.map((j) => (j.pinnedTo ? j.pinnedTo === v.id : canCarry(v, j))));

  const near = jobs.map((_, i) => jobs.map((__, k) => k).sort((a, b) => T[place[i] * size + place[a]] - T[place[i] * size + place[b]]));

  const work = (v: number, seconds: number) => dayWeight(vans[v], seconds, fairness);
  /** How much later the van may leave for a stop that starts at s after `waited` seconds of waiting: see `canWait`. */
  const roomFor = (j: number, s: number, waited: number) => waited + Math.max(0, close[j] - SPARE - s);

  function measure(v: number, list: number[]): Route {
    const van = vans[v];
    const r: Route = { jobs: list, start: new Array<number>(list.length), waited: [], roomTo: [], roomFrom: new Array<number>(fairness > 0 ? list.length : 0), load: [0, 0, 0], back: van.shift[0], depart: van.shift[0], cost: 0 };
    if (list.length === 0) return r;
    let at = van.start;
    let clock = van.shift[0];
    let waited = 0;
    let drive = 0;
    let late = 0;
    for (let i = 0; i < list.length; i++) {
      const j = list[i];
      const d = T[at * size + place[j]];
      drive += d;
      const s = Math.max(clock + d, open[j]);
      if (s > close[j]) late += s - close[j];
      r.start[i] = s;
      if (fairness > 0) {
        waited += s - clock - d;
        r.waited.push(waited);
        r.roomTo.push(Math.min(i ? r.roomTo[i - 1] : Infinity, roomFor(j, s, waited)));
      }
      clock = s + service[j];
      at = place[j];
      for (let k = 0; k < 3; k++) r.load[k] += load[j][k];
    }
    if (fairness > 0) {
      let room = Infinity;
      for (let i = list.length - 1; i >= 0; i--) r.roomFrom[i] = room = Math.min(room, roomFor(list[i], r.start[i], r.waited[i]));
      r.depart += Math.min(waited, room);
    }
    if (van.end !== undefined) { drive += T[at * size + van.end]; clock += T[at * size + van.end]; }
    r.back = clock;
    late += Math.max(0, clock - van.shift[1]);
    r.cost = drive + LATE_WEIGHT * late + work(v, r.back - r.depart);
    return r;
  }

  /** Extra cost of job j at position p, or Infinity once it cannot beat `best`. */
  function insertCost(v: number, r: Route, j: number, p: number, best: number): number {
    const van = vans[v];
    const list = r.jobs;
    const from = p === 0 ? van.start : place[list[p - 1]];
    const last = p === list.length;
    const to = last ? van.end : place[list[p]];
    const cut = to === undefined || (last && list.length === 0) ? 0 : T[from * size + to];
    let cost = T[from * size + place[j]] + (to === undefined ? 0 : T[place[j] * size + to]) - cut;
    if (cost >= best) return Infinity;

    const clock = p === 0 ? van.shift[0] : r.start[p - 1] + service[list[p - 1]];
    let s = Math.max(clock + T[from * size + place[j]], open[j]);
    if (s > close[j]) cost += LATE_WEIGHT * (s - close[j]);
    if (cost >= best) return Infinity;
    let leave = s + service[j];
    let at = place[j];
    let back = r.back;
    let shifted = true;
    for (let i = p; i < list.length; i++) {
      const k = list[i];
      s = Math.max(leave + T[at * size + place[k]], open[k]);
      const old = r.start[i];
      if (s === old) { shifted = false; break; }
      cost += LATE_WEIGHT * (Math.max(0, s - close[k]) - Math.max(0, old - close[k]));
      if (s > old && cost >= best) return Infinity;
      leave = s + service[k];
      at = place[k];
    }
    if (shifted) {
      back = van.end === undefined ? leave : leave + T[at * size + van.end];
      const oldOver = list.length ? Math.max(0, r.back - van.shift[1]) : 0;
      cost += LATE_WEIGHT * (Math.max(0, back - van.shift[1]) - oldOver);
    }
    if (fairness === 0 || cost >= best) return cost;
    return cost + work(v, back - departWith(v, r, j, p)) - (list.length ? work(v, r.back - r.depart) : 0);
  }

  /** When the van leaves with job j at position p. */
  function departWith(v: number, r: Route, j: number, p: number): number {
    const list = r.jobs;
    let at = p === 0 ? vans[v].start : place[list[p - 1]];
    let clock = p === 0 ? vans[v].shift[0] : r.start[p - 1] + service[list[p - 1]];
    let waited = p === 0 ? 0 : r.waited[p - 1];
    let room = p === 0 ? Infinity : r.roomTo[p - 1];
    for (let i = p - 1; i < list.length; i++) {
      const k = i < p ? j : list[i];
      const arrive = clock + T[at * size + place[k]];
      const s = Math.max(arrive, open[k]);
      waited += s - arrive;
      if (i >= p && s === r.start[i]) {
        // From here on nothing moves; only the wait before it is another.
        const more = waited - r.waited[i];
        room = Math.min(room, r.roomFrom[i] + more);
        waited = r.waited[list.length - 1] + more;
        break;
      }
      room = Math.min(room, roomFor(k, s, waited));
      clock = s + service[k];
      at = place[k];
    }
    return vans[v].shift[0] + Math.min(waited, room);
  }

  const fits = (v: number, r: Route, j: number) =>
    allowed[v][j] && r.jobs.length < maxStops[v]
    && r.load[0] + load[j][0] <= limit[v][0] && r.load[1] + load[j][1] <= limit[v][1] && r.load[2] + load[j][2] <= limit[v][2];

  let routes: Route[] = vans.map((_, v) => measure(v, []));
  let left: number[] = jobs.map((_, i) => i);
  if (from) {
    const index = new Map(jobs.map((j, i) => [j.id, i]));
    routes = vans.map((van, v) => measure(v, (from.routes[van.id] ?? []).flatMap((id) => index.get(id) ?? [])));
    const placed = new Set(routes.flatMap((r) => r.jobs));
    left = left.filter((i) => !placed.has(i));
  }

  const priority = (i: number) => jobs[i].priority ?? 1;
  const orders: ((a: number, b: number) => number)[] = [
    (a, b) => load[b][0] + load[b][1] + load[b][2] - load[a][0] - load[a][1] - load[a][2],
    (a, b) => (close[a] - open[a]) - (close[b] - open[b]) || 0,
    (a, b) => close[a] - close[b] || 0,
    (a, b) => open[a] - open[b] || 0,
    (a, b) => priority(b) - priority(a),
  ];

  function shuffle(list: number[]) {
    for (let i = list.length - 1; i > 0; i--) {
      const k = Math.floor(rand() * (i + 1));
      [list[i], list[k]] = [list[k], list[i]];
    }
  }

  function recreate(current: Route[], absent: number[]): number[] {
    shuffle(absent);
    const pick = Math.floor(rand() * (orders.length + 3));
    if (pick < orders.length) absent.sort(orders[pick]);
    const out: number[] = [];
    for (const j of absent) {
      let best = price[j];
      let bestV = -1;
      let bestP = 0;
      for (let v = 0; v < vans.length; v++) {
        const r = current[v];
        if (!fits(v, r, j)) continue;
        for (let p = 0; p <= r.jobs.length; p++) {
          const c = insertCost(v, r, j, p, best);
          // Now and then a better place is overlooked, which keeps the search from circling.
          if (c < best && (bestV < 0 || rand() >= BLINK)) { best = c; bestV = v; bestP = p; }
        }
      }
      if (bestV < 0) { out.push(j); continue; }
      const list = current[bestV].jobs.slice();
      list.splice(bestP, 0, j);
      current[bestV] = measure(bestV, list);
    }
    return out;
  }

  function ruin(current: Route[], absent: number[]) {
    const owner = new Int32Array(n).fill(-1);
    let used = 0;
    let placed = 0;
    current.forEach((r, v) => { if (r.jobs.length) used++; placed += r.jobs.length; for (const j of r.jobs) owner[j] = v; });
    if (placed === 0) return;
    const longest = Math.min(STRING_MAX, placed / used);
    const strings = Math.floor(1 + rand() * ((4 * REMOVE_AVERAGE) / (1 + longest) - 1));
    const touched = new Set<number>();
    const seedJob = Math.floor(rand() * n);
    for (const j of near[seedJob]) {
      if (touched.size >= strings) break;
      const v = owner[j];
      if (v < 0 || touched.has(v)) continue;
      touched.add(v);
      const list = current[v].jobs;
      const length = Math.floor(1 + rand() * Math.min(list.length, longest));
      const pos = list.indexOf(j);
      // Half the time a few stops inside the string stay, so routes can loosen without breaking.
      let keep = 0;
      if (rand() < 0.5) while (length + keep < list.length && rand() > 0.01 && keep < length) keep++;
      const span = length + keep;
      const first = Math.max(0, Math.min(list.length - span, pos - Math.floor(rand() * span)));
      const keepFrom = keep ? first + Math.floor(rand() * (length + 1)) : -1;
      const next: number[] = [];
      list.forEach((k, i) => {
        const inString = i >= first && i < first + span && !(keep && i >= keepFrom && i < keepFrom + keep);
        if (inString) { absent.push(k); owner[k] = -1; } else next.push(k);
      });
      current[v] = measure(v, next);
    }
  }

  const cost = (list: Route[], out: number[]) => list.reduce((s, r) => s + r.cost, 0) + out.reduce((s, j) => s + price[j], 0);

  left = recreate(routes, left);
  let now = cost(routes, left);
  let best = { routes, left, cost: now };
  if (n > 1 && vans.length > 0) {
    const begin = performance.now();
    const hot = Math.max(1, now / Math.max(n, 10) / 2);
    const cold = Math.max(0.05, hot / 1000);
    let progress = 0;
    for (let i = 0; progress < 1; i++) {
      if (rounds !== undefined) progress = (i + 1) / rounds;
      else if ((i & 15) === 0) progress = (performance.now() - begin) / ms;
      const next = routes.slice();
      const absent = left.slice();
      ruin(next, absent);
      const out = recreate(next, absent);
      const value = cost(next, out);
      const heat = hot * Math.pow(cold / hot, Math.min(1, progress));
      if (value < now - heat * Math.log(rand())) {
        routes = next;
        left = out;
        now = value;
        if (value < best.cost - 1e-6) best = { routes, left, cost: value };
      }
    }
  }

  return {
    routes: Object.fromEntries(vans.map((v, i) => [v.id, best.routes[i].jobs.map((j) => jobs[j].id)])),
    left: best.left.map((j) => jobs[j].id),
  };
}

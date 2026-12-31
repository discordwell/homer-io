import type { LngLat } from '../components/map/index.js';
import { MINUTE, problemOf, type DayOrder } from './day-data.js';
import type { Day, DayEvent, Decision } from './day.js';
import { pathOf, pointOn } from './geometry.js';

/** Everything the screens show at one moment of a day. */
export interface VanNow {
  id: string;
  name: string;
  index: number;
  at: LngLat;
  heading: number;
  state: 'shop' | 'driving' | 'stuck' | 'door' | 'back';
  /** Order it drives to or stands at. */
  job: string | null;
  /** Orders still to do after that one. */
  ahead: string[];
  served: number;
  total: number;
  /** Largest expected delay over a promise, in seconds; 0 when all is well. */
  late: number;
  /** Seconds it has been standing still. */
  still: number;
}

export type OrderState = 'open' | 'planned' | 'next' | 'door' | 'delivered' | 'neighbor' | 'nobody';

export interface OrderNow {
  order: DayOrder;
  state: OrderState;
  van: string | null;
  /** Position in the route, from 1. */
  seq: number;
  /** Stops the van makes before this one. */
  before: number;
  /** Expected arrival, or the time it was done. */
  time: number;
  late: number;
}

export interface Now {
  t: number;
  vans: VanNow[];
  orders: Map<string, OrderNow>;
  events: DayEvent[];
  decision: Decision | null;
  delivered: number;
  onTime: number;
  meters: number;
}

const GRACE = 5 * MINUTE;
/** How long a driver rings before nobody is home. */
export const RING = 1.5 * MINUTE;

export function nowOf(day: Day, t: number): Now {
  const orders = new Map<string, OrderNow>();
  const seen = new Set(day.events.filter((e) => e.kind === 'order' && e.t <= t).map((e) => e.job));
  for (const order of day.data.orders) {
    if (seen.has(order.id)) orders.set(order.id, { order, state: 'open', van: null, seq: 0, before: 0, time: 0, late: 0 });
  }
  const { seconds, meters } = day.problem.travel;
  const jobs = new Map([...day.problem.jobs, ...(t < day.retimed ? problemOf(day.data).jobs : [])].map((j) => [j.id, j]));
  const planned = t >= day.planned;
  let driven = 0;

  const vans = day.lines.map((line, index): VanNow => {
    const van = day.data.vans[index];
    const result: VanNow = {
      id: van.id, name: van.name, index, at: day.data.at, heading: 0, state: 'shop', job: null, ahead: [], served: 0, total: 0, late: 0, still: 0,
    };
    let clock = line.segments[0].from;
    let place = 0;
    let seq = 0;
    let arrivesAt = 0;

    for (const s of line.segments) {
      if (s.from > t) break;
      if (s.kind === 'drive') {
        const stood = s.stuck ? Math.max(0, Math.min(t, s.stuck.to) - s.stuck.from) : 0;
        const whole = s.to - s.from - (s.stuck ? s.stuck.to - s.stuck.from : 0);
        const share = whole > 0 ? Math.min(1, (t - s.from - stood) / whole) : 1;
        const spot = s.a === s.b ? { at: result.at, heading: result.heading } : pointOn(pathOf(day.data.paths[s.a][s.b]), share);
        const isStuck = !!s.stuck && t >= s.stuck.from && t < s.stuck.to;
        result.at = spot.at;
        result.heading = spot.heading;
        result.state = s.job === null && t >= s.to ? 'back' : isStuck ? 'stuck' : 'driving';
        result.still = isStuck ? t - s.stuck!.from : 0;
        result.job = s.job;
        driven += meters[s.a][s.b] * share;
        // Once the office has asked, everybody counts with the driver's own guess.
        const wait = isStuck && day.events.some((e) => e.kind === 'stuck' && e.t <= t) ? s.stuck!.to - t : 0;
        arrivesAt = t + wait + whole * (1 - share);
        clock = arrivesAt;
        place = s.b;
      } else {
        if (!s.job.startsWith('meet:')) seq += 1;
        const o = orders.get(s.job);
        const done = t >= s.to;
        if (o) {
          const promise = jobs.get(s.job)?.window?.[1] ?? Infinity;
          Object.assign(o, {
            van: line.van, seq, before: 0, time: done && s.result !== 'nobody' ? s.to : s.from, late: Math.max(0, s.from - promise - GRACE),
            state: s.result === 'nobody' && t > s.from + RING ? 'nobody' : !done ? 'door' : s.result === 'neighbor' ? 'neighbor' : 'delivered',
          });
          if (done && s.result !== 'nobody') result.served += 1;
        }
        result.state = done ? 'driving' : 'door';
        result.job = done ? null : s.job;
        clock = s.to;
        place = s.place;
      }
    }

    // What the office expects from here on.
    const queue = line.queues.filter((q) => q.t <= t).at(-1)?.jobs ?? [];
    let before = 0;
    const expect = (id: string, arrive: number, state: OrderState) => {
      const job = jobs.get(id)!;
      const start = Math.max(arrive, job.window?.[0] ?? arrive);
      const late = Math.max(0, start - (job.window?.[1] ?? Infinity) - GRACE);
      const o = orders.get(id);
      if (o && planned) {
        seq += 1;
        Object.assign(o, { van: line.van, seq, before, time: start, late, state });
      }
      before += 1;
      result.late = Math.max(result.late, late ? late + GRACE : 0);
      clock = start + job.service;
      place = job.place;
    };
    if (result.state !== 'door' && result.job) expect(result.job, arrivesAt, t >= line.segments[0].from ? 'next' : 'planned');
    else if (result.state === 'door') before = 1;
    for (const id of queue) expect(id, clock + seconds[place][jobs.get(id)!.place], 'planned');
    if (t < line.segments[0].from) result.state = 'shop';
    result.ahead = planned ? queue : [];
    result.total = result.served + result.ahead.filter((id) => !id.startsWith('meet:')).length + (result.job && !result.job.startsWith('meet:') ? 1 : 0);
    return result;
  });

  const list = [...orders.values()];
  const done = list.filter((o) => o.state === 'delivered' || o.state === 'neighbor');
  const retried = new Set(day.events.filter((e) => e.kind === 'nobody').map((e) => e.job));
  return {
    t, vans, orders,
    events: day.events.filter((e) => e.t <= t && e.kind !== 'order'),
    decision: day.decisions.find((d) => t >= d.from && t < d.until) ?? null,
    delivered: done.length,
    onTime: done.filter((o) => o.late === 0 || retried.has(o.order.id)).length,
    meters: driven,
  };
}

/** The streets a van still has to drive, from where it is now. */
export function roadAhead(day: Day, now: Now, vanIndex: number): LngLat[] {
  const van = now.vans[vanIndex];
  const line = day.lines[vanIndex];
  if (now.t < day.planned || van.state === 'back') return [];
  const jobs = new Map(day.problem.jobs.map((j) => [j.id, j]));
  const out: LngLat[] = [];
  let place = 0;
  const current = line.segments.filter((s) => s.from <= now.t).at(-1);
  if (current?.kind === 'drive') {
    if (current.a !== current.b) {
      const path = pathOf(day.data.paths[current.a][current.b]);
      const whole = current.to - current.from - (current.stuck ? current.stuck.to - current.stuck.from : 0);
      const stood = current.stuck ? Math.max(0, Math.min(now.t, current.stuck.to) - current.stuck.from) : 0;
      out.push(van.at, ...path.points.slice(pointOn(path, (now.t - current.from - stood) / whole).index + 1));
    }
    place = current.b;
  } else if (current) {
    place = current.place;
  }
  const rest = [...van.ahead.map((id) => jobs.get(id)!.place), 0];
  if (current?.kind === 'drive' && current.job === null) return out;
  for (const next of rest) {
    if (next !== place) out.push(...pathOf(day.data.paths[place][next]).points);
    place = next;
  }
  return out;
}

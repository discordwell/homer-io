import type { DriverRoute, DriverStop, TrackingData, TrackingState } from '@homer-io/shared';
import { NEW_WORK, type Work } from '../components/driver/work.js';
import { MINUTE, type DayOrder } from './day-data.js';
import { first, type Day } from './day.js';
import { RING, roadAhead, type Now, type VanNow } from './now.js';
import { doorstep } from './doorstep.js';

/** The demo day happens today, on the visitor's clock. */
const midnight = new Date().setHours(0, 0, 0, 0);
export const msOf = (t: number) => midnight + t * 1000;
const iso = (t: number) => new Date(msOf(t)).toISOString();
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

const COLOR = { flowers: '#C2417C', furniture: '#2F6B4F', pharmacy: '#1D6FB8' } as const;

/** When each customer's part of the day is over, in order. */
function endings(day: Day): { job: string; t: number }[] {
  return day.lines.flatMap((l) => l.segments).flatMap((s) => (s.kind === 'stop' && (s.result === 'delivered' || s.result === 'neighbor') ? [{ job: s.job, t: s.to }] : []))
    .sort((a, b) => a.t - b.t);
}

/** The customer worth watching now: one after another, those with a story. */
export function customerInFocus(day: Day, now: Now, picked: string | null): string | null {
  if (now.decision?.id === 'home') return now.decision.job ?? null;
  if (picked) {
    const van = now.vans.find((v) => v.id === picked);
    return van?.job && now.orders.has(van.job) ? van.job : van?.ahead.find((id) => now.orders.has(id)) ?? null;
  }
  const absent = day.decisions.find((d) => d.id === 'home');
  const story = (id: string) => day.data.orders.find((o) => o.id === id)?.gift || id === absent?.job || (now.orders.get(id)?.late ?? 0) > 0;
  const ends = endings(day);
  if (absent?.job && now.t > absent.from - 6 * MINUTE && now.t < absent.until + 4 * MINUTE) return absent.job;
  return (ends.find((e) => story(e.job) && e.t + 5 * MINUTE > now.t) ?? ends.find((e) => e.t > now.t) ?? ends.at(-1))?.job ?? null;
}

export function trackingOf(day: Day, now: Now, id: string): TrackingData {
  const order = day.data.orders.find((o) => o.id === id) as DayOrder;
  const o = now.orders.get(id);
  const van = now.vans.find((v) => v.id === o?.van);
  const out = van && van.state !== 'shop';
  const promise = order.window ? { from: iso(Math.max(order.window[0], order.window[1] - 90) * MINUTE), to: iso(order.window[1] * MINUTE) } : null;
  const span = promise ?? (o ? { from: iso(Math.floor(o.time / 1800) * 1800), to: iso(Math.floor(o.time / 1800) * 1800 + 3600) } : null);
  const here = van && { at: van.at, exact: true };

  const state = ((): TrackingState => {
    if (!o || o.state === 'open' || !van || !here) return { is: 'received' };
    if (o.state === 'delivered' || o.state === 'neighbor') {
      return { is: 'delivered', at: iso(o.time), takenBy: o.state === 'delivered' ? first(order.name) : null, left: o.state === 'neighbor' ? 'neighbor' : null, photos: [doorstep(day.data.kind)] };
    }
    if (o.state === 'nobody') return { is: 'missed', at: iso(o.time), why: 'not_home' };
    if (o.state === 'door') return { is: 'arriving', van: here };
    if (!out) return { is: 'planned', day: iso(o.time), window: span };
    if (o.before > 0) return { is: 'on_way', stopsBefore: o.before, window: o.late ? { from: iso(o.time - 5 * MINUTE), to: iso(o.time + 10 * MINUTE) } : span, van: here };
    if (o.time - now.t < MINUTE && van.state !== 'stuck') return { is: 'arriving', van: here };
    const road = roadAhead(day, now, van.index);
    const end = road.findIndex((p) => Math.abs(p[0] - order.at[0]) + Math.abs(p[1] - order.at[1]) < 0.0004);
    return { is: 'next', eta: iso(o.time), van: here, way: end > 0 ? road.slice(0, end + 1) : null };
  })();
  const got = state.is === 'delivered';

  return {
    orderId: id, now: iso(now.t), timezone,
    shop: { name: day.data.name, color: COLOR[day.data.kind], phone: day.data.phone, logoUrl: null },
    thing: day.data.kind === 'pharmacy' ? 'package' : day.data.kind === 'furniture' ? 'furniture' : order.gift ? 'gift' : 'flowers',
    recipient: first(order.name), driver: van ? first(van.name) : null, street: order.street, home: order.at, state,
    late: o && o.late > 0 && order.window ? { promisedBy: iso(order.window[1] * MINUTE) } : null,
    gift: order.gift ? { from: got ? order.gift.from : null, message: got ? order.gift.text : null } : null,
    todo: [
      ...(order.sign && !got ? [{ kind: 'sign' as const }] : []),
      ...(order.needs?.includes('two people') && !got ? [{ kind: 'make_room' as const, people: 2, assembly: /assemble/.test(order.item) }] : []),
    ],
    wish: { place: null, note: order.note ?? null },
    places: state.is === 'missed' ? ['again', 'neighbor'] : order.sign ? [] : ['door', 'neighbor'],
    canWrite: !got, thanks: null,
  };
}

/** What the driver of a van has on the phone right now. */
export function driverOf(day: Day, now: Now, van: VanNow): { route: DriverRoute; work: Work } {
  const mine = [...now.orders.values()].filter((o) => o.van === van.id).sort((a, b) => a.seq - b.seq);
  const stops = mine.map((o): DriverStop => {
    const done = o.state === 'delivered' || o.state === 'neighbor' || (o.state === 'nobody' && van.job !== o.order.id);
    const [from, until] = o.order.window ?? [];
    return {
      id: o.order.id, name: o.order.name, phone: day.data.phone, street: o.order.street, town: o.order.area, at: o.order.at,
      from: from && from * MINUTE > now.t ? iso(from * MINUTE) : null, until: until ? iso(until * MINUTE) : null, parcels: o.order.size ?? 1, weight: null,
      extras: day.data.kind === 'pharmacy' ? (o.order.needs?.includes('cooler') ? ['Keep cold'] : []) : [o.order.item], note: o.order.note ?? null,
      needsPhoto: day.data.kind === 'flowers', needsSignature: !!o.order.sign,
      state: done ? (o.state === 'nobody' ? 'failed' : 'delivered') : 'open', doneAt: done ? iso(o.time) : null, reason: o.state === 'nobody' ? 'Not home' : null,
    };
  });
  const line = day.lines[van.index];
  const starts = line.segments[0].from;
  const running = now.t >= starts;
  const over = van.state === 'back' || stops.every((s) => s.state !== 'open');
  const standing = line.segments.find((s) => s.kind === 'stop' && s.job === van.job && s.from <= now.t && s.to > now.t);
  const step = van.state !== 'door' || !standing ? 'driving' : standing.kind === 'stop' && standing.result === 'nobody' && now.t > standing.from + RING ? 'trouble' : 'here';
  return {
    route: {
      id: van.id, name: 'Morning', color: van.index, state: over ? 'done' : running ? 'running' : 'planned', startAt: iso(starts), firstAt: mine[0] ? iso(mine[0].time) : null,
      startedAt: running ? iso(starts) : null, endedAt: over ? iso(Math.min(now.t, line.clock)) : null, home: day.data.at, stops,
    },
    work: { ...NEW_WORK, stopId: van.job, step },
  };
}

export type PhoneSide = 'customer' | 'driver';

/** Says whose phone it is. */
export function phoneOwner(day: Day, now: Now, side: PhoneSide, picked: string | null): string {
  const customer = customerInFocus(day, now, picked);
  if (side === 'customer') return day.data.orders.find((o) => o.id === customer)?.name ?? '';
  return (now.vans.find((v) => v.id === (picked ?? now.decision?.van ?? now.orders.get(customer ?? '')?.van)) ?? now.vans[0]).name;
}

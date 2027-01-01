import type { DayBoard, VanTiming } from '@homer-io/shared/planning';
import type { FullDay, Quote } from './board.js';

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
const hour = new Intl.DateTimeFormat(undefined, { hour: 'numeric', timeZone: 'UTC' });
// "10:24" where the axis already says morning or afternoon.
const short = (text: string) => text.replace(/\s?[AP]M$/i, '');

/** Seconds on the clock of the day, as people write the time. */
export const clock = (t: number) => time.format(t * 1000);
export const clockShort = (t: number) => short(clock(t));
export const hourName = (t: number) => hour.format(t * 1000);

export const DAY = 86400;
/** The value of a time field, and back. */
export const written = (t: number) => `${String(Math.floor(t / 3600) % 24).padStart(2, '0')}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}`;
export function secondsOf(field: string): number {
  const [h, m] = field.split(':').map(Number);
  return h * 3600 + m * 60;
}

/** "1:00 – 3:00 PM", and "11:00 AM – 1:00 PM" across noon. */
export function between(from: number, to: number): string {
  const half = (t: number) => Math.floor(t / (DAY / 2));
  return `${half(from) === half(to) ? clockShort(from) : clock(from)} – ${clock(to)}`;
}

/** "1:00 – 3:00 PM"; "by 10:00 AM" when it may come any time before. */
export function promise([from, to]: [number, number]): string {
  if (from <= 0) return `by ${clock(to)}`;
  return to >= 2 * DAY ? `from ${clock(from)}` : between(from, to);
}

export const listOf = (names: string[]) => (names.length < 2 ? names.join() : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

export function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function span(seconds: number): string {
  const min = Math.round(Math.abs(seconds) / 60);
  if (min < 60) return `${min} min`;
  return min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min / 60} h`;
}

export function far(meters: number, units: DayBoard['units']): string {
  const n = Math.abs(meters) / (units === 'metric' ? 1000 : 1609.344);
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units === 'metric' ? 'km' : 'mi'}`;
}

/** From here on a longer working day is said, on top of the driving that is in it. */
const LONGER_DAY = 3600;

const OVER: Record<string, string> = { weight: 'too heavy', volume: 'too full', count: 'too many parcels', stops: 'too many stops' };
export const tooMuch = (over: string[]) => over.map((o) => OVER[o] ?? 'too much').join(', ');

export interface Cost {
  /** What a customer or the driver would feel. */
  bad: string;
  /** The driving, "+6 min, +2.1 km", or the time it costs the driver, "+6 min, day 5 h longer". */
  drive: string;
}

export function costInWords({ change, lacks }: Pick<Quote, 'change' | 'lacks'>, units: DayBoard['units']): Cost {
  if (lacks.length) return { bad: `needs ${lacks.join(' and ')}`, drive: '' };
  const bad: string[] = [];
  if (change.over.length) bad.push(tooMuch(change.over));
  if (change.lateStops > 0) bad.push(`${count(change.lateStops, 'customer')} late`);
  else if (change.lateSeconds >= 60) bad.push(`${span(change.lateSeconds)} later`);
  if (change.overtime >= 60) bad.push(`back ${span(change.overtime)} too late`);
  const waits = change.dayLonger - Math.max(0, change.driveSeconds) >= LONGER_DAY;
  const day = waits ? [`day ${Math.round(change.dayLonger / 3600)} h longer`] : [];
  if (Math.abs(change.driveSeconds) < 30 && Math.abs(change.driveMeters) < 300) return { bad: bad.join(', '), drive: ['No extra driving', ...day].join(', ') };
  const signed = (n: number, text: string) => (/^0(\.0)? /.test(text) ? [] : [`${n > 0 ? '+' : '−'}${text}`]);
  const drive = [...signed(change.driveSeconds, span(change.driveSeconds)), ...(waits ? day : signed(change.driveMeters, far(change.driveMeters, units)))];
  return { bad: bad.join(', '), drive: drive.join(', ') };
}

/** The one thing to know about the day, and whether it is good news. */
export function headline(day: FullDay, times: VanTiming[]): { text: string; tone: 'todo' | 'bad' | 'good' | 'quiet' } {
  const left = day.plan.left.length;
  const placed = times.reduce((n, t) => n + t.stops.length, 0);
  if (left + placed === 0) return { text: 'No open orders', tone: 'quiet' };
  if (placed === 0) return { text: `${count(left, 'order')} to plan`, tone: 'todo' };
  const late = times.reduce((n, t) => n + t.lateStops, 0);
  const full = times.find((t) => t.over.length);
  const long = [...times].sort((a, b) => b.overtime - a.overtime)[0];
  const bad = [
    left && `${count(left, 'order')} without a van`,
    late && `${count(late, 'customer')} late`,
  ].filter(Boolean).join(', ');
  if (bad) return { text: bad, tone: 'bad' };
  if (full) return { text: `${day.vans[full.vanId].name}: ${tooMuch(full.over)}`, tone: 'bad' };
  if (long.overtime >= 300) return { text: `${day.vans[long.vanId].name} is back ${span(long.overtime)} too late`, tone: 'bad' };
  return { text: 'Everyone on time', tone: 'good' };
}

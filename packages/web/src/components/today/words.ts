import { createContext, useContext } from 'react';
import type { Today, TodayNeed, TodayStop, TodayVan } from '@homer-io/shared';

/** The shop's time zone. Every time on the screen is the time on the shop's wall, as on the planning board. */
export const ShopZone = createContext<string | undefined>(undefined);

export function useClock(): (iso: string) => string {
  const timeZone = useContext(ShopZone);
  return (iso) => new Date(iso).toLocaleTimeString([], { timeZone, hour: 'numeric', minute: '2-digit' }).replace(' ', '\u00a0');
}
/** "1:00 – 3:00 PM", and "11:00 AM – 1:00 PM" across noon. */
export function useBetween(): (from: string, until: string) => string {
  const clock = useClock();
  return (from, until) => {
    const [a, b] = [clock(from), clock(until)];
    const half = (t: string) => /[AP]M$/i.exec(t)?.[0];
    return `${half(a) === half(b) ? a.replace(/\s?[AP]M$/i, '') : a} – ${b}`;
  };
}

/** "1:00 – 3:00 PM"; "by 10:00 AM" when it may come any time of the day before. */
export function usePromise(): (from: string | null, until: string | null) => string {
  const timeZone = useContext(ShopZone);
  const clock = useClock();
  const between = useBetween();
  return (from, until) => {
    if (!until) return from ? `from ${clock(from)}` : '';
    const midnight = !from || new Date(from).toLocaleTimeString('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }) === '00:00';
    return midnight ? `by ${clock(until)}` : between(from!, until);
  };
}
export const stateOf = (s: TodayStop) => (s.state === 'open' || s.state === 'next' ? (s.late ? 'late' : s.state) : s.state);
export const first = (name: string) => name.split(' ')[0];
export const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function minutes(n: number): string {
  if (n < 90) return `${n}\u00a0min`;
  const hours = Math.round(n / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

export function names(vans: TodayVan[]): string {
  const list = vans.map((v) => first(v.name));
  return list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

const PRESSING: TodayNeed['kind'][] = ['late', 'not_delivered', 'not_left', 'no_driver'];
export const isPressing = (need: TodayNeed) => PRESSING.includes(need.kind);

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const spelled = (n: number, one: string) => `${WORDS[n] ?? n} ${n === 1 ? one : `${one}s`}`;

/** The one sentence of the screen. */
export function headline(today: Today): string {
  const pressing = today.needs.filter(isPressing);
  if (pressing.length) {
    const people = pressing.every((n) => n.kind === 'late' || n.kind === 'not_delivered');
    return `${spelled(pressing.length, people ? 'customer' : 'thing')} ${pressing.length === 1 ? 'needs' : 'need'} you`;
  }
  const plan = today.needs.find((n) => n.kind === 'to_plan');
  if (plan) return `${spelled(plan.count, 'order')} to plan`;
  if (today.needs.some((n) => n.kind === 'to_send')) return 'Ready to send out';
  if (today.vans.some((v) => v.state === 'out')) return 'All on time';
  if (today.delivered) return 'All done';
  return 'Nothing to deliver';
}

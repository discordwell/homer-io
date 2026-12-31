import type { DriverDay, DriverRoute, DriverStop } from '@homer-io/shared';

/** Where the driver is with the stop in hand. One step is one screen. */
export type Step = 'go' | 'driving' | 'here' | 'photo' | 'sign' | 'trouble' | 'neighbor' | 'other';

/** The stop in hand and what was collected for it so far. Kept on the phone, so a reload changes nothing. */
export interface Work {
  /** Chosen from the list; null is the next one in order. */
  stopId: string | null;
  step: Step;
  photo: Blob | null;
  signature: Blob | null;
  /** Where the parcel stayed when nobody opened: "At the door", "With a neighbor, 1286". */
  left: string | null;
  /** The stop just ended, while its confirmation shows. */
  ended: { stopId: string; end: StopEnd } | null;
}

export type StopEnd =
  | { as: 'delivered'; left: string | null; photo: Blob | null; signature: Blob | null }
  | { as: 'failed'; reason: string; photo: Blob | null };

export const NEW_WORK: Work = { stopId: null, step: 'go', photo: null, signature: null, left: null, ended: null };

/** The stop on the screen: the chosen one while it is open, otherwise the next open one. */
export function stopInHand(route: DriverRoute, work: Work): DriverStop | null {
  const open = route.stops.filter((s) => s.state === 'open');
  return open.find((s) => s.id === work.stopId) ?? open[0] ?? null;
}

/** The proof the order still asks for before it counts as delivered. */
export function missingProof(stop: DriverStop, work: Work): 'photo' | 'sign' | null {
  if (stop.needsPhoto && !work.photo) return 'photo';
  if (stop.needsSignature && !work.signature) return 'sign';
  return null;
}

export function startRoute(route: DriverRoute, at: string): DriverRoute {
  return route.state === 'planned' ? { ...route, state: 'running', startedAt: at } : route;
}

/** The route after a stop has ended. The last one ends the route. */
export function endStop(route: DriverRoute, stopId: string, end: StopEnd, at: string): DriverRoute {
  const stops = route.stops.map((s): DriverStop => s.id === stopId && s.state === 'open'
    ? { ...s, state: end.as, doneAt: at, reason: end.as === 'failed' ? end.reason : null } : s);
  const over = stops.every((s) => s.state !== 'open');
  return { ...route, stops, state: over ? 'done' : route.state, endedAt: over ? route.endedAt ?? at : route.endedAt };
}

/**
 * The route to show: the one the driver is on, then today's next one, then the
 * one just finished, then a later one. `stay` is the route on the screen; it
 * stays after its last stop, for the tally, until the driver goes on.
 */
export function pickRoute(day: DriverDay, stay: string | null, now: number): DriverRoute | null {
  const planned = day.routes.filter((r) => r.state === 'planned');
  const doneToday = day.routes.filter((r) => r.state === 'done' && r.endedAt && isToday(r.endedAt, now));
  return day.routes.find((r) => r.state === 'running')
    ?? [...planned, ...doneToday].find((r) => r.id === stay)
    ?? planned.find((r) => !r.startAt || isToday(r.startAt, now) || Date.parse(r.startAt) < now)
    ?? doneToday.at(-1) ?? planned[0] ?? null;
}

export function isToday(iso: string, now: number): boolean {
  return new Date(iso).toDateString() === new Date(now).toDateString();
}

/** "10:42", as the phone's owner writes it. */
export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** "10:00 – 11:30 AM" */
export function clockSpan(from: string, until: string): string {
  const [a, b] = [clock(from), clock(until)];
  const half = / ?[AP]M$/i.exec(b)?.[0];
  return `${half && a.endsWith(half) ? a.slice(0, -half.length) : a} – ${b}`;
}

/** "1284 Valencia St, Apt 3" in the parts a driver looks for: the number on the house, the street, the way inside. */
export function readStreet(line: string): { house: string | null; street: string; inside: string | null } {
  const [first, ...rest] = line.split(',');
  const [, house = null, street = first] = /^(\d\S*)\s+(.+)$/.exec(first.trim()) ?? [];
  return { house, street: street.trim(), inside: rest.join(',').trim() || null };
}

export function parcels(n: number): string {
  return n === 1 ? '1 parcel' : `${n} parcels`;
}

/** Opens the maps app of the phone with the way to the place. */
export function mapsLink({ at, street, town }: Pick<DriverStop, 'at' | 'street' | 'town'>): string {
  const place = encodeURIComponent(at ? `${at[1]},${at[0]}` : `${street}, ${town}`);
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
    ? `https://maps.apple.com/?daddr=${place}&dirflg=d`
    : `https://www.google.com/maps/dir/?api=1&destination=${place}&travelmode=driving`;
}

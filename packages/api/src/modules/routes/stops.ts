import type { TodayStop } from '@homer-io/shared';
import type { orders } from '../../lib/db/schema/orders.js';
import { getOsrmETAs } from '../../lib/routing/index.js';

const MINUTE = 60_000;
/** Less than this is not worth a call. */
const LATE_MIN = 5;
/** Minutes at the door when the order does not say. */
const DOOR_MIN = 4;
/** The way back, among the arrivals. */
export const HOME = 'home';

export type Order = typeof orders.$inferSelect;

export const placeOf = (lat: string | null, lng: string | null): [number, number] | null => (lat && lng ? [Number(lng), Number(lat)] : null);
export const streetOf = (o: Order) => (o.deliveryAddress as { street?: string } | null)?.street ?? '';
export const isOpen = (o: Order) => !['delivered', 'failed', 'returned'].includes(o.status);

export function lineOf(waypoints: unknown): string | null {
  const line = Array.isArray(waypoints) ? waypoints[0] : null;
  return typeof line === 'string' && line ? line : null;
}

/** One stop as the office sees it, on Today and on the page of its route. */
export function stopOf(o: Order, arrives: Date | null, now: number, next = false): TodayStop {
  const done = o.status === 'delivered';
  const failed = !done && !isOpen(o);
  const due = o.timeWindowEnd?.getTime();
  const late = done || failed || !due ? 0 : Math.round((Math.max(arrives?.getTime() ?? 0, now) - due) / MINUTE);
  return {
    id: o.id,
    n: o.stopSequence ?? 0,
    name: o.recipientName,
    street: streetOf(o),
    phone: o.recipientPhone,
    note: o.notes,
    at: placeOf(o.deliveryLat, o.deliveryLng),
    state: done ? 'done' : failed ? 'failed' : next ? 'next' : 'open',
    promisedFrom: o.timeWindowStart?.toISOString() ?? null,
    promisedUntil: o.timeWindowEnd?.toISOString() ?? null,
    arrives: arrives?.toISOString() ?? null,
    doneAt: o.completedAt?.toISOString() ?? null,
    late: late > LATE_MIN ? late : 0,
  };
}

/** When a van that is on the road gets to each stop still to come, and with `home` also when it is back. */
export async function arrivals(routeId: string, van: [lng: number, lat: number], ahead: Order[], vehicleType: string, now: number, home?: [lng: number, lat: number] | null): Promise<Map<string, Date>> {
  const placed = ahead.filter((o) => o.deliveryLat && o.deliveryLng);
  const door = (o: Order) => o.serviceDurationMinutes ?? DOOR_MIN;
  const points = placed.map((o) => ({ orderId: o.id, sequence: o.stopSequence ?? 0, lat: Number(o.deliveryLat), lng: Number(o.deliveryLng), serviceDurationMinutes: door(o) }));
  if (home) points.push({ orderId: HOME, sequence: points.length + 1, lat: home[1], lng: home[0], serviceDurationMinutes: 0 });
  const { stops } = await getOsrmETAs(routeId, [van[1], van[0]], points, vehicleType);
  // The estimate counts the time at the door; a customer waits for the van to arrive.
  return new Map(stops.flatMap((s, i) => (s.etaMinutes === null ? [] : [[s.orderId, new Date(now + (s.etaMinutes - points[i].serviceDurationMinutes) * MINUTE)] as const])));
}

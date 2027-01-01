import { eq, inArray } from 'drizzle-orm';
import { stateWord, type Today, type TodayStop, type TodayVan } from '@homer-io/shared';
import { db } from '../../db/index.js';
import { drivers } from '../../db/schema/drivers.js';
import { orders } from '../../db/schema/orders.js';
import { routes } from '../../db/schema/routes.js';
import { haversineDistance } from '../../geo.js';
import { clock, promise, type Shop } from '../words.js';

/** The day, a driver and an order as the tools tell them: in the words and the time of the shop. */

const DOING: Record<TodayVan['state'], string> = { out: 'On the road', sent: 'Leaves soon', in: 'Free', off: 'Off today' };
const AT_THE_DOOR_KM = 0.06;

export interface NextStop { customer: string; street: string; arrives?: string; atTheDoor?: true }

export interface DriverInDay {
  driverId: string;
  name: string;
  doing: string;
  stopsDone?: number;
  stopsToCome?: number;
  next?: NextStop;
  lastStopAt?: string;
}

export interface DayInWords {
  now: string;
  delivered: number;
  stopsToCome: number;
  late: { orderId: string; customer: string; driverId: string; driver: string; routeId: string; minutesLate: number; arrives?: string; promisedUntil: string }[];
  notDelivered: { orderId: string; customer: string; street: string; reason: string; driver?: string }[];
  notLeft: { driver: string; minutesAgo: number }[];
  withoutDriver: { routeId: string; name: string; stops: number }[];
  toPlan?: { orders: number; firstPromisedBy?: string };
  toSendOut?: { routes: number; stops: number };
  drivers: DriverInDay[];
}

const isAhead = (s: TodayStop) => s.state === 'open' || s.state === 'next';

function nextOf(van: TodayVan, shop: Shop): NextStop | undefined {
  const stop = van.round?.stops.find((s) => s.state === 'next');
  if (!stop) return undefined;
  const near = van.at && stop.at && haversineDistance(van.at[1], van.at[0], stop.at[1], stop.at[0]) < AT_THE_DOOR_KM;
  return { customer: stop.name, street: stop.street, arrives: stop.arrives ? clock(stop.arrives, shop) : undefined, atTheDoor: near || undefined };
}

function driverInDay(van: TodayVan, shop: Shop): DriverInDay {
  const stops = van.round?.stops ?? [];
  const last = stops.filter(isAhead).at(-1);
  return {
    driverId: van.id, name: van.name, doing: DOING[van.state],
    ...(van.round && { stopsDone: stops.filter((s) => !isAhead(s)).length, stopsToCome: stops.filter(isAhead).length }),
    next: nextOf(van, shop),
    lastStopAt: last?.arrives ? clock(last.arrives, shop) : undefined,
  };
}

export function dayInWords(today: Today, shop: Shop): DayInWords {
  const van = (id: string | null) => today.vans.find((v) => v.id === id);
  const day: DayInWords = {
    now: clock(new Date(), shop),
    delivered: today.delivered,
    stopsToCome: today.vans.flatMap((v) => v.round?.stops ?? []).filter(isAhead).length,
    late: [], notDelivered: [], notLeft: [], withoutDriver: [],
    drivers: today.vans.map((v) => driverInDay(v, shop)),
  };
  for (const need of today.needs) {
    if (need.kind === 'late') {
      day.late.push({
        orderId: need.stop.id, customer: need.stop.name, driverId: need.vanId, driver: van(need.vanId)!.name, routeId: van(need.vanId)!.round!.id,
        minutesLate: need.stop.late, arrives: need.stop.arrives ? clock(need.stop.arrives, shop) : undefined, promisedUntil: clock(need.stop.promisedUntil!, shop),
      });
    } else if (need.kind === 'not_delivered') {
      day.notDelivered.push({ orderId: need.stop.id, customer: need.stop.name, street: need.stop.street, reason: need.reason, driver: van(need.vanId)?.name });
    } else if (need.kind === 'not_left') day.notLeft.push({ driver: van(need.vanId)!.name, minutesAgo: need.minutes });
    else if (need.kind === 'no_driver') day.withoutDriver.push({ routeId: need.roundId, name: need.name, stops: need.stops });
    else if (need.kind === 'to_plan') day.toPlan = { orders: need.count, firstPromisedBy: need.firstUntil ? clock(need.firstUntil, shop) : undefined };
    else day.toSendOut = { routes: need.rounds, stops: need.stops };
  }
  return day;
}

export interface OrderInWords {
  orderId: string;
  customer: string;
  street: string;
  state: string;
  promised: string;
  driver?: string;
  routeId?: string;
  /** For an order on a round that is out. */
  arrives?: string;
  minutesLate?: number;
  stopsBefore?: number;
  deliveredAt?: string;
  reason?: string;
}

type Row = Pick<typeof orders.$inferSelect, 'id' | 'recipientName' | 'deliveryAddress' | 'status' | 'timeWindowStart' | 'timeWindowEnd'>;

/** Orders with who brings them and when, as far as today knows. The open ones first. */
export async function ordersInWords(rows: Row[], today: Today, shop: Shop): Promise<OrderInWords[]> {
  if (rows.length === 0) return [];
  const more = new Map((await db.select({ id: orders.id, routeId: orders.routeId, completedAt: orders.completedAt, reason: orders.failureReason, driver: drivers.name })
    .from(orders).leftJoin(routes, eq(orders.routeId, routes.id)).leftJoin(drivers, eq(routes.driverId, drivers.id))
    .where(inArray(orders.id, rows.map((r) => r.id)))).map((r) => [r.id, r]));
  const ahead = new Map(today.vans.flatMap((v) => (v.round?.stops ?? []).filter(isAhead).map((stop, before) => [stop.id, { stop, before }] as const)));
  const open = (r: Row) => Number(['delivered', 'failed', 'returned'].includes(r.status));
  return [...rows].sort((a, b) => open(a) - open(b)).map((r) => {
    const known = more.get(r.id);
    const coming = ahead.get(r.id);
    return {
      orderId: r.id,
      customer: r.recipientName,
      street: (r.deliveryAddress as { street?: string } | null)?.street ?? '',
      state: stateWord(r.status),
      promised: promise(r.timeWindowStart, r.timeWindowEnd, shop),
      driver: known?.driver ?? undefined,
      routeId: known?.routeId ?? undefined,
      ...(coming && { arrives: coming.stop.arrives ? clock(coming.stop.arrives, shop) : undefined, minutesLate: coming.stop.late || undefined, stopsBefore: coming.before }),
      deliveredAt: r.status === 'delivered' && known?.completedAt ? clock(known.completedAt, shop) : undefined,
      reason: (r.status === 'failed' && known?.reason) || undefined,
    };
  });
}

export interface DriverInWords extends DriverInDay {
  phone?: string;
  vehicle?: string;
  routeId?: string;
  late: string[];
  stops: { orderId: string; customer: string; street: string; state: string; arrives?: string; minutesLate?: number }[];
}

export function driverInWords(van: TodayVan, shop: Shop): DriverInWords {
  const stops = van.round?.stops ?? [];
  return {
    ...driverInDay(van, shop),
    phone: van.phone ?? undefined,
    vehicle: van.vehicle ?? undefined,
    routeId: van.round?.id,
    late: stops.filter((s) => s.late).map((s) => s.name),
    stops: stops.filter(isAhead).map((s) => ({
      orderId: s.id, customer: s.name, street: s.street, state: s.state === 'next' ? 'Next' : stateWord(van.state === 'out' ? 'in_transit' : 'assigned'),
      arrives: s.arrives ? clock(s.arrives, shop) : undefined, minutesLate: s.late || undefined,
    })),
  };
}

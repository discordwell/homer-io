import type { DeliveryPlace, TrackingData, TrackingState, TrackingThing, TrackingTodo } from '@homer-io/shared';
import { haversineDistance } from '@homer-io/shared';
import type { orders } from '../../lib/db/schema/orders.js';
import type { routes } from '../../lib/db/schema/routes.js';

type Order = typeof orders.$inferSelect;
type LngLat = [number, number];

/** Everything the tracking page is made from, as read from the database. */
export interface TrackingFacts {
  order: Order;
  industry: string | null;
  timezone: string;
  shop: TrackingData['shop'];
  route: Pick<typeof routes.$inferSelect, 'status' | 'plannedStartAt'> | null;
  driver: { name: string; at: LngLat | null; seenAt: Date | null } | null;
  /** Homes of the other customers on the route. They never leave this module. */
  others: { at: LngLat | null; before: boolean; open: boolean }[];
  arrival: Date | null;
  way: LngLat[] | null;
  proof: { takenBy: string | null; notes: string | null; photos: string[] } | null;
}

const MINUTE = 60_000;
const VAN_FRESH = 15 * MINUTE;
/** A van this close to another customer's door is shown as a neighborhood, in km. */
const NEAR_OTHERS = 0.15;
const AT_THE_DOOR = 0.2;
/** About 400 m. Fine enough for "over there", too coarse for a house number. */
const COARSE = 0.004;

const THINGS: Partial<Record<string, TrackingThing>> = {
  florist: 'flowers', furniture: 'furniture', restaurant: 'food', grocery: 'groceries',
};
/** Shops whose parcel is nobody's business: no picture of it, and somebody has to take it. */
const PRIVATE = new Set(['pharmacy', 'cannabis']);

export function buildTracking(facts: TrackingFacts, now: Date): TrackingData {
  const { order, industry } = facts;
  const state = stateOf(facts, now);
  const over = state.is === 'delivered';
  const address = (order.deliveryAddress ?? {}) as { street?: string };
  const gift = order.isGift || !!order.giftMessage;

  return {
    orderId: order.id,
    now: now.toISOString(),
    timezone: facts.timezone,
    shop: facts.shop,
    thing: gift && !over && !PRIVATE.has(industry ?? '') ? 'gift' : THINGS[industry ?? ''] ?? 'package',
    recipient: firstName(order.recipientName),
    driver: facts.driver && (isOnRoad(state) || over || state.is === 'missed') ? firstName(facts.driver.name) : null,
    street: address.street ?? null,
    home: homeOf(order),
    state,
    late: lateness(facts, state, now),
    gift: gift ? {
      from: (over || order.showSender) && order.senderName ? firstName(order.senderName) : null,
      message: over ? order.giftMessage : null,
    } : null,
    todo: over || state.is === 'missed' || state.is === 'cancelled' ? [] : todos(order, industry),
    wish: {
      place: order.customerPlace === 'again' && state.is !== 'missed' ? null : order.customerPlace as DeliveryPlace | null,
      note: order.customerNote,
    },
    places: placesFor(order, industry, state),
    canWrite: !over && state.is !== 'cancelled',
    thanks: order.customerThanks,
  };
}

/** Before the van leaves nobody sees where it is; afterwards only its own customers do. */
export function isUnderWay(order: Pick<Order, 'status'>, route: Pick<typeof routes.$inferSelect, 'status'> | null): boolean {
  return order.status === 'in_transit' && route?.status === 'in_progress';
}

function isOnRoad(state: TrackingState): boolean {
  return state.is === 'on_way' || state.is === 'next' || state.is === 'arriving';
}

function stateOf(facts: TrackingFacts, now: Date): TrackingState {
  const { order, route } = facts;
  switch (order.status) {
    case 'delivered': {
      const left = whereLeft(`${facts.proof?.notes ?? ''} ${facts.proof?.takenBy ?? ''}`);
      return {
        is: 'delivered',
        at: order.completedAt?.toISOString() ?? null,
        takenBy: !left && facts.proof?.takenBy ? firstName(facts.proof.takenBy) : null,
        left,
        photos: PRIVATE.has(facts.industry ?? '') ? [] : facts.proof?.photos ?? [],
      };
    }
    case 'failed':
      return { is: 'missed', at: order.completedAt?.toISOString() ?? null, why: whyMissed(order) };
    case 'returned':
      return { is: 'cancelled' };
  }
  if (isUnderWay(order, route)) return roadState(facts, now);

  const window = windowOf(order);
  if (window) return { is: 'planned', day: window.from, window };
  if (route?.status === 'planned' && route.plannedStartAt) {
    return { is: 'planned', day: route.plannedStartAt.toISOString(), window: null };
  }
  return { is: 'received' };
}

/** The driver's app writes "At the door" or "With a neighbor, 1286" into the note or the signer's name. The words themselves stay inside. */
function whereLeft(notes: string): 'door' | 'neighbor' | null {
  if (/neighbou?r/i.test(notes)) return 'neighbor';
  return /\bdoor\b|porch/i.test(notes) ? 'door' : null;
}

function roadState(facts: TrackingFacts, now: Date): TrackingState {
  const { order, driver, arrival } = facts;
  const fresh = driver?.at && driver.seenAt && now.getTime() - driver.seenAt.getTime() < VAN_FRESH;
  const at = fresh ? driver.at : null;
  const van = at && shownVan(at, facts);
  const eta = fresh ? arrival : null;
  const stopsBefore = facts.others.filter((o) => o.before && o.open).length;

  if (stopsBefore > 0) {
    return { is: 'on_way', stopsBefore, van, window: eta ? spanAround(eta, stopsBefore, order.timeWindowStart) : windowOf(order) };
  }
  const home = homeOf(order);
  if ((at && home && km(at, home) < AT_THE_DOOR) || (eta && eta.getTime() - now.getTime() < MINUTE)) {
    return { is: 'arriving', van };
  }
  return { is: 'next', eta: eta?.toISOString() ?? null, van, way: van?.exact ? facts.way : null };
}

function shownVan(at: LngLat, facts: TrackingFacts): { at: LngLat; exact: boolean } {
  const home = homeOf(facts.order);
  const atOwnDoor = home && km(at, home) < NEAR_OTHERS;
  const atAnothers = facts.others.some((o) => o.at && km(at, o.at) < NEAR_OTHERS);
  if (atAnothers && !atOwnDoor) {
    return { at: [coarse(at[0]), coarse(at[1])], exact: false };
  }
  return { at, exact: true };
}

const coarse = (degrees: number) => Number((Math.round(degrees / COARSE) * COARSE).toFixed(4));

/** The more stops in between, the wider the honest answer. Rounded to five minutes, and not before the promised time begins. */
function spanAround(eta: Date, stopsBefore: number, opensAt: Date | null) {
  const step = 5 * MINUTE;
  const down = (t: number) => Math.floor(t / step) * step;
  const middle = Math.max(eta.getTime(), opensAt?.getTime() ?? 0);
  const from = Math.max(down(middle - (3 + stopsBefore) * MINUTE), opensAt?.getTime() ?? 0);
  const to = down(middle + (5 + 4 * stopsBefore) * MINUTE) + step;
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

function lateness({ order, arrival }: TrackingFacts, state: TrackingState, now: Date): TrackingData['late'] {
  const promised = order.timeWindowEnd;
  if (!promised || state.is === 'delivered' || state.is === 'missed' || state.is === 'cancelled') return null;
  const expected = isOnRoad(state) && arrival ? Math.max(arrival.getTime(), now.getTime()) : now.getTime();
  return expected > promised.getTime() + 5 * MINUTE ? { promisedBy: promised.toISOString() } : null;
}

function windowOf(order: Order) {
  const { timeWindowStart: from, timeWindowEnd: to } = order;
  return from && to ? { from: from.toISOString(), to: to.toISOString() } : null;
}

/** The worker sorts the driver's words into a category some seconds later, so the words count until then. */
function whyMissed(order: Order): Extract<TrackingState, { is: 'missed' }>['why'] {
  switch (order.failureCategory) {
    case 'not_home': return 'not_home';
    case 'access_denied': return 'no_access';
    case 'wrong_address': return 'wrong_address';
    case null: break;
    default: return 'other';
  }
  const words = order.failureReason ?? '';
  if (/not home|no ?(one|body)|no answer/i.test(words)) return 'not_home';
  if (/access|gate|locked/i.test(words)) return 'no_access';
  if (/address/i.test(words)) return 'wrong_address';
  return 'other';
}

function todos(order: Order, industry: string | null): TrackingTodo[] {
  const todo: TrackingTodo[] = [];
  if (industry === 'cannabis') todo.push({ kind: 'id' });
  if (order.requiresSignature) todo.push({ kind: 'sign' });
  const due = Number(order.cashAmount ?? 0) - Number(order.cashCollected ?? 0);
  if (due > 0 && order.paymentMethod !== 'prepaid') {
    todo.push({ kind: 'pay', amount: industry === 'pharmacy' ? null : due.toFixed(2) });
  }
  const people = order.crewSize ?? 1;
  if (industry === 'furniture' && (people > 1 || order.assemblyRequired)) {
    todo.push({ kind: 'make_room', people, assembly: order.assemblyRequired });
  }
  if (order.haulAway) todo.push({ kind: 'old_piece' });
  return todo;
}

function placesFor(order: Order, industry: string | null, state: TrackingState): DeliveryPlace[] {
  if (state.is === 'delivered' || state.is === 'cancelled') return [];
  const mustBeThere = order.requiresSignature || industry === 'furniture' || PRIVATE.has(industry ?? '')
    || todos(order, industry).some((t) => t.kind === 'pay');
  const places: DeliveryPlace[] = mustBeThere ? [] : ['door', 'neighbor'];
  return state.is === 'missed' ? ['again', ...places] : places;
}

function homeOf(order: Order): LngLat | null {
  return order.deliveryLng && order.deliveryLat ? [Number(order.deliveryLng), Number(order.deliveryLat)] : null;
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0];

const km = (a: LngLat, b: LngLat) => haversineDistance(a[1], a[0], b[1], b[0]);

const PLACE_WORDS: Record<DeliveryPlace, string> = {
  door: 'Leave it at the door.', neighbor: 'Leave it with a neighbor.', again: 'Please try again.',
};

type Wish = { place: string | null; note: string | null };

export const wishWords = ({ place, note }: Wish): string =>
  [place && PLACE_WORDS[place as DeliveryPlace], note].filter(Boolean).join(' ');

function customerLine(wish: Wish): string {
  const words = wishWords(wish);
  return words && `Customer: ${words}`;
}

/** Puts the customer's words under the shop's notes, in place of their earlier ones. */
export function notesWithWish(notes: string | null, before: Wish, after: Wish): string | null {
  const old = customerLine(before);
  const lines = (notes ?? '').split('\n');
  const kept = (old ? lines.filter((line) => line !== old) : lines).join('\n').trimEnd();
  return [kept, customerLine(after)].filter(Boolean).join('\n') || null;
}

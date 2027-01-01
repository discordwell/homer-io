import { randomUUID } from 'node:crypto';
import type { AIProvider, ProviderMessage, ProviderResponse } from './providers.js';
import type { DayInWords, DriverInDay, DriverInWords, OrderInWords } from './tools/day.js';
import { first, list, many, minutes } from './words.js';

/**
 * Answers in a demo workspace on a server that has no key for a model. It
 * understands a fixed set of questions, calls the same tools through the same
 * loop as a model would, and puts their real results into short sentences.
 * Like a model it keeps nothing: every turn is worked out from the messages.
 */
export class PreparedAnswers implements AIProvider {
  async createMessage({ messages }: { messages: ProviderMessage[] }): Promise<ProviderResponse> {
    const { say, use } = nextMove(messages);
    return {
      stopReason: use ? 'tool_use' : 'end_turn',
      content: [
        ...(say ? [{ type: 'text' as const, text: say }] : []),
        ...(use ? [{ type: 'tool_use' as const, id: randomUUID(), name: use[0], input: use[1] }] : []),
      ],
    };
  }
}

/** Say something, use a tool, or both. Without a tool the answer is finished. */
interface Move { say?: string; use?: [tool: string, input: Record<string, unknown>] }

interface Talk {
  /** The question in plain small letters, with a space at both ends. */
  q: string;
  day: DayInWords;
  /** The driver it is about. */
  driver?: DriverInDay;
  /** Who shall get something: "give it to Jonas". */
  to?: DriverInDay;
  /** What is left of the question when all usual words are gone: the name of a customer. */
  customer: string;
  /** What a tool brought in this turn, or why it could not. */
  got: <T>(tool: string) => { value?: T; why?: string } | undefined;
}

const plain = (s: string) => ` ${s.toLowerCase().normalize('NFD').replace(/['’]s\b/g, '').replace(/[\u0300-\u036f'’]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()} `;

/** Words that are never a name here. */
const USUAL = new Set(`a about after again ahead all already also am an and any anybody anyone anything are around arrival arrive arrives arriving as asap at available
away back be because been before behind being best better bit bring brings but by call called came can cancel cant check client clients come comes coming could customer customers day
deliver delivered deliveries delivery did didnt do does doing done dont driver drivers drop early else empty eta every everybody everyone everything expect expected far fast faster
finish finished fix flowers follow for free from get gets getting give given go goes going gone good got great had hand has hasnt have he heading hello help her here hers hey hi
him his home homer hour hours how hows i if ill in into is isnt it its job just know last late later left let lets like long look lost make many map may me message might
minute minutes missed month more most move much my name near need needs new next no nobody not nothing notify now number of off ok on one only open or order orders other our out over
package packages parcel parcels people phone place plan planned please problem problems put quick quickly reach reached ready really receive receives redeliver reorder retry right road round
route routes running said say see send sent she shop should show sick so somebody someone soon status summary overview report week sooner still stop stops stuck switch take takes tell text than thank thanks
that the their them then there these they thing things think this those time to today tomorrow tonight too track try turn two unwell until up update us van vans wait waiting
want wants was wasnt way we well went were what whats when wheres where which while who whos whose why will with without wont work working works worry would write wrong
yes yet you your mr mrs ms miss`.split(/\s+/));

const oneApart = (a: string, b: string): boolean => {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  const [x, y] = [a.slice(i), b.slice(i)];
  const swapped = x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2);
  return swapped || x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1);
};

/** Drivers named in a text, in that order. A slip of one letter is forgiven where nobody is meant exactly. */
function named(text: string, drivers: DriverInDay[]): DriverInDay[] {
  const words = plain(text).trim().split(' ');
  const parts = (d: DriverInDay) => plain(d.name).trim().split(' ');
  const find = (fits: (word: string, part: string) => boolean) => words.flatMap((w) => {
    const all = drivers.filter((d) => parts(d).some((p) => fits(w, p) || (w.endsWith('s') && fits(w.slice(0, -1), p))));
    // Two of the same first name: the last name decides, when it is said.
    const exact = all.filter((d) => parts(d).every((p) => words.includes(p)));
    return exact.length ? exact : all;
  });
  const exact = find((w, p) => w === p);
  return [...new Set(exact.length ? exact : find((w, p) => p.length > 3 && !USUAL.has(w) && oneApart(w, p)))];
}

const ON_THE_ROAD = (day: DayInWords) => day.drivers.filter((d) => d.stopsToCome);

// ---------- What it can talk about, the first that fits ----------

interface Topic { hears: RegExp; /** Only when a driver is named. */ driver?: true; if?: (t: Talk) => boolean; answer: (t: Talk) => Move }

const lateLine = (l: DayInWords['late'][number]) => `${l.customer} gets it ${minutes(l.minutesLate)} late${l.arrives ? `: ${first(l.driver)} is there at ${l.arrives}, promised by ${l.promisedUntil}` : ''}.`;
const missedLine = (n: DayInWords['notDelivered'][number]) => (/^nobody (was )?home$/i.test(n.reason) ? `Nobody home for ${n.customer}, ${n.street}.` : `${n.customer} did not get it: ${n.reason.toLowerCase()}.`);
const stillLate = (found: { customer: string; minutes: number }[], late = [...found].sort((a, b) => b.minutes - a.minutes)) => (late.length === 0 ? 'Nobody gets it late.'
  : late.length === 1 ? `${late[0].customer} gets it ${minutes(late[0].minutes)} late.` : `${list(late.map((l) => `${l.customer} (${minutes(l.minutes)})`), 3)} get it late.`);

const planOpen = (say?: string): Move => ({ say, use: ['auto_dispatch', {}] });

function answerLate(t: Talk): Move {
  const { day, driver, got } = t;
  const told = got<{ sent: string[] }>('text_running_late');
  if (told) return afterTexts(told);
  const theirs = driver && day.late.filter((l) => l.driverId === driver.driverId);
  if (driver && !theirs!.length) {
    const { say, use } = answerDriver(t);
    return use ? { use } : { say: `${driver.stopsToCome ? `${first(driver.name)} is on time.\n` : ''}${say}` };
  }
  const late = theirs ?? day.late;
  const [worst] = late;
  if (!worst) return { say: ['Nobody is late. Every promised time holds.', ...day.notDelivered.map(missedLine)].join('\n') };
  const order = got<{ visits: { customer: string; arrives: string; minutesLate?: number }[] }>('optimize_route');
  if (order?.value) {
    const now = order.value.visits.filter((v) => late.some((l) => l.customer === v.customer));
    return { say: now.map((v) => `${v.customer} gets it at ${v.arrives} now${v.minutesLate ? `, ${minutes(v.minutesLate)} late` : ''}.`).join('\n') || 'The driver sees the new order now.' };
  }
  if (order) return { say: 'Another order of the stops does not help. You can tell them.', use: ['text_running_late', { driverId: worst.driverId }] };
  return { say: late.slice(0, 4).map(lateLine).join('\n'), use: ['optimize_route', { routeId: worst.routeId }] };
}

function afterTexts({ value, why }: { value?: { sent: string[]; cannotReach?: string[] }; why?: string }): Move {
  if (!value) return { say: why };
  return { say: `Each of them has the new time.${value.cannotReach?.length ? ` ${list(value.cannotReach, 3)} left no phone number.` : ''}` };
}

function answerDriver({ driver, got }: Talk): Move {
  const found = got<{ drivers: DriverInWords[] }>('find_driver');
  if (!found) return { use: ['find_driver', { search: driver!.name }] };
  const d = found.value?.drivers[0];
  if (!d) return { say: found.why ?? `I cannot find ${driver!.name}.` };
  const name = first(d.name);
  if (d.doing === 'Off today') return { say: `${name} is off today.` };
  if (!d.stopsToCome) return { say: `${name} is free.` };
  if (!d.next) return { say: `${name} has not left yet, with ${many(d.stopsToCome, 'stop')} to do.` };
  const { customer, street, arrives, atTheDoor } = d.next;
  const more = d.stopsToCome - 1;
  return {
    say: [
      atTheDoor ? `${name} is at ${street}, for ${customer}.` : `${name} is on the way to ${customer}, ${street}${arrives ? `, and there at ${arrives}` : ''}.`,
      more ? `${many(more, 'stop')} after that${d.lastStopAt ? `, the last at about ${d.lastStopAt}` : ''}.` : 'That is the last stop.',
      ...(d.late.length ? [`${list(d.late, 3)} ${d.late.length === 1 ? 'gets' : 'get'} it late.`] : []),
    ].join('\n'),
  };
}

const asName = (words: string) => words.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const isOpen = (o: OrderInWords) => ['To plan', 'Planned', 'On the way'].includes(o.state);

function orderLine(o: OrderInWords): string {
  const promised = o.promised === 'Any time' ? '' : ` Promised ${o.promised}.`;
  if (o.state === 'Delivered') return `${o.customer} got it${o.deliveredAt ? ` at ${o.deliveredAt}` : ''}${o.driver ? ` from ${first(o.driver)}` : ''}.`;
  if (o.state === 'Not delivered') return `${o.customer} did not get it: ${(o.reason ?? 'not delivered').toLowerCase()}.`;
  if (o.state === 'Not coming') return `The order for ${o.customer} is not coming.`;
  if (o.state === 'To plan') return `The order for ${o.customer} waits for a plan.${promised}`;
  if (!o.arrives) return `${o.driver ? first(o.driver) : 'Somebody'} brings it to ${o.customer} and has not left yet.${promised}`;
  const before = o.stopsBefore ? `, ${many(o.stopsBefore, 'stop')} before that` : ', the next stop';
  return `${o.customer} gets it at ${o.arrives} from ${o.driver ? first(o.driver) : 'the van'}${before}.${o.minutesLate ? ` That is ${minutes(o.minutesLate)} late.` : promised}`;
}

function answerCustomer({ customer, got }: Talk): Move {
  const found = got<{ orders: OrderInWords[] }>('search_orders');
  if (!found) return { use: ['search_orders', { search: asName(customer), limit: 10 }] };
  const orders = found.value?.orders ?? [];
  if (orders.length === 0) return { say: found.why ?? `There is no order for “${asName(customer)}”.` };
  const open = orders.filter(isOpen);
  return { say: (open.length ? open.slice(0, 3) : orders.slice(0, 1)).map(orderLine).join('\n') };
}

function answerSick({ driver, got }: Talk): Move {
  const done = got<{ takes: { driver: string }[]; late: { customer: string; minutes: number }[]; left: string[] }>('take_driver_off');
  if (!done) return driver!.doing === 'Off today' ? { say: `${first(driver!.name)} is off today already.` } : { use: ['take_driver_off', { driverId: driver!.driverId }] };
  if (!done.value) return { say: done.why };
  const { takes, late, left } = done.value;
  if (takes.length === 0 && left.length === 0) return { say: 'There was nothing to hand over.' };
  return { say: [takes.length ? `${list(takes.map((t) => first(t.driver)))} ${takes.length === 1 ? 'has' : 'have'} it on the phone now. ${stillLate(late)}` : '', left.length ? `Nobody can take ${list(left, 3)}. You find that among the orders to plan.` : ''].filter(Boolean).join('\n') };
}

function answerBack({ driver, got }: Talk): Move {
  const done = got('take_driver_off');
  if (done) return { say: done.value ? 'Good to have everybody.' : done.why };
  return driver!.doing === 'Off today' ? { use: ['take_driver_off', { driverId: driver!.driverId, back: true }] } : { say: `${first(driver!.name)} works today.` };
}

function answerAgain({ day, customer, got }: Talk): Move {
  const done = got<{ customers: string[] }>('deliver_again');
  if (done) return { say: done.value ? 'Plan the open orders when you are ready, and somebody brings it.' : done.why };
  const found = got<{ orders: OrderInWords[] }>('search_orders');
  if (found) {
    const again = found.value?.orders.find((o) => o.state === 'Not delivered');
    if (again) return { use: ['deliver_again', { orderIds: [again.orderId] }] };
    return found.value?.orders.length ? { say: orderLine(found.value.orders[0]) } : { say: `There is no order for “${asName(customer)}”.` };
  }
  const meant = customer ? day.notDelivered.filter((n) => customer.split(' ').some((w) => plain(n.customer).includes(` ${w} `))) : day.notDelivered;
  if (meant.length) return { say: meant.map(missedLine).join('\n'), use: ['deliver_again', { orderIds: meant.map((n) => n.orderId) }] };
  return customer ? { use: ['search_orders', { search: asName(customer), limit: 10 }] } : { say: 'Everybody was home today. Nobody waits for another try.' };
}

function answerTell({ day, driver, got }: Talk): Move {
  const done = got<{ sent: string[]; cannotReach: string[] }>('text_running_late');
  if (done) return afterTexts(done);
  const about = driver?.driverId ?? day.late[0]?.driverId;
  if (about) return { use: ['text_running_late', { driverId: about }] };
  const out = ON_THE_ROAD(day);
  return { say: out.length ? `Whose customers? ${list(out.map((d) => first(d.name)), 4)} ${out.length === 1 ? 'is' : 'are'} on the road.` : 'Nobody is on the road, so nobody waits.' };
}

function answerPlan({ day, got }: Talk): Move {
  const done = got<{ vans: { driver: string; leaves: string }[]; late: { customer: string; minutes: number }[] }>('auto_dispatch');
  if (done?.value) return { say: `${done.value.vans.slice(0, 5).map((v, i) => `${first(v.driver)} ${i ? '' : 'leaves '}at ${v.leaves}`).join(', ')}. ${stillLate(done.value.late)}\nSend it out when you are ready.` };
  if (done) return { say: done.why };
  const sent = got('send_out');
  if (sent) return afterSending(sent);
  if (day.toPlan) return planOpen();
  return day.toSendOut ? { say: 'Everything is planned.', use: ['send_out', {}] } : { say: 'No order waits for a plan.' };
}

const afterSending = ({ value, why }: { value?: unknown; why?: string }): Move => ({ say: value ? 'They have it on their phones now.' : why });

function answerSend(t: Talk): Move {
  const sent = t.got('send_out');
  if (sent) return afterSending(sent);
  if (t.day.toSendOut && !t.got('auto_dispatch')) return { use: ['send_out', {}] };
  if (t.got('auto_dispatch')) return answerPlan(t);
  return t.day.toPlan ? planOpen('Nothing is planned yet. First the plan.') : { say: 'No route waits to be sent out.' };
}

function answerGive({ to: driver, customer, got }: Talk): Move {
  const done = got<{ takes: { back: string }[]; late: { customer: string; minutes: number }[] }>('move_stops');
  if (done) return { say: done.value ? stillLate(done.value.late) : done.why };
  if (!customer) return { say: `Whose order shall ${first(driver!.name)} take? Say it with the customer’s name.` };
  const found = got<{ orders: OrderInWords[] }>('search_orders');
  if (!found) return { use: ['search_orders', { search: asName(customer), limit: 10 }] };
  const orders = found.value?.orders ?? [];
  if (orders.length === 0) return { say: `There is no order for “${asName(customer)}”.` };
  const open = orders.filter(isOpen);
  const names = [...new Set(open.map((o) => o.customer))];
  if (names.length > 1) return { say: `Which one: ${list(names, 4).replace(' and ', ' or ')}?` };
  // With two orders of one customer, the one that driver does not have yet.
  const order = open.find((o) => o.driver !== driver!.name) ?? open[0];
  if (!order) return { say: orderLine(orders[0]) };
  if (order.driver === driver!.name) return { say: `${first(driver!.name)} has that one already. ${orderLine(order)}` };
  return { use: ['move_stops', { orderIds: [order.orderId], driverId: driver!.driverId }] };
}

function answerReorder(t: Talk): Move {
  const { driver, got } = t;
  const done = got<{ visits: { customer: string; arrives: string }[] }>('optimize_route');
  if (done?.value) return { say: done.value.visits[0] ? `The next stop is ${done.value.visits[0].customer} at ${done.value.visits[0].arrives}.` : 'The driver sees it now.' };
  if (done) return { say: done.why };
  const found = got<{ drivers: DriverInWords[] }>('find_driver');
  if (!found) return { use: ['find_driver', { search: driver!.name }] };
  const routeId = found.value?.drivers[0]?.routeId;
  return routeId ? { use: ['optimize_route', { routeId }] } : { say: `${first(driver!.name)} has no round now.` };
}

function answerCancel({ driver, got }: Talk): Move {
  const done = got('cancel_route');
  if (done) return { say: done.value ? 'Plan the open orders, and somebody else brings them.' : done.why };
  const found = got<{ drivers: DriverInWords[] }>('find_driver');
  if (!found) return { use: ['find_driver', { search: driver!.name }] };
  const routeId = found.value?.drivers[0]?.routeId;
  return routeId ? { use: ['cancel_route', { routeId }] } : { say: `${first(driver!.name)} has no round now.` };
}

function answerPhone({ driver, got }: Talk): Move {
  const found = got<{ drivers: DriverInWords[] }>('find_driver');
  if (!found) return { use: ['find_driver', { search: driver!.name }] };
  const phone = found.value?.drivers[0]?.phone;
  return { say: phone ? `${driver!.name}: ${phone}` : `There is no phone number for ${first(driver!.name)}.` };
}

function answerFree({ day }: Talk): Move {
  const free = day.drivers.filter((d) => d.doing === 'Free').map((d) => first(d.name));
  if (free.length) return { say: `${list(free)} ${free.length === 1 ? 'is' : 'are'} free.` };
  const soon = ON_THE_ROAD(day).filter((d) => d.lastStopAt).sort((a, b) => a.stopsToCome! - b.stopsToCome!)[0];
  return { say: soon ? `Nobody. ${first(soon.name)} is done first, with the last stop at about ${soon.lastStopAt}.` : 'Nobody is free.' };
}

function answerDay({ day }: Talk): Move {
  const free = day.drivers.filter((d) => d.doing === 'Free').map((d) => first(d.name));
  const calm = day.late.length + day.notDelivered.length + day.notLeft.length + day.withoutDriver.length === 0;
  return {
    say: [
      `${day.delivered} delivered, ${day.stopsToCome} to go.${calm && day.stopsToCome ? ' Everybody is on time.' : ''}`,
      ...(day.late.length > 2 ? [`${day.late.length} customers get it late. The worst is ${day.late[0].customer} with ${minutes(day.late[0].minutesLate)}.`] : day.late.map(lateLine)),
      ...(day.notDelivered.length > 2 ? [`${day.notDelivered.length} customers did not get it.`] : day.notDelivered.map(missedLine)),
      ...day.notLeft.map((n) => `${first(n.driver)} has not left, planned ${minutes(n.minutesAgo)} ago.`),
      ...day.withoutDriver.map((r) => `${r.name} has no driver, with ${many(r.stops, 'stop')}.`),
      ...(day.toSendOut ? [`${many(day.toSendOut.routes, 'route')} ${day.toSendOut.routes === 1 ? 'is' : 'are'} planned and not sent out.`] : []),
      ...(day.toPlan ? [`${many(day.toPlan.orders, 'order')} to plan${day.toPlan.firstPromisedBy ? `, the first promised by ${day.toPlan.firstPromisedBy}` : ''}${free.length ? `. ${list(free)} ${free.length === 1 ? 'is' : 'are'} free` : ''}.`] : []),
    ].join('\n'),
  };
}

function canDo(day: DayInWords): string {
  const out = ON_THE_ROAD(day)[0] ?? day.drivers[0];
  return list(['“Who is late?”', ...(out ? [`“Where is ${first(out.name)}?”`] : []), day.toPlan ? '“Plan the open orders”' : '“How is the day going?”']).replace(' and ', ' or ');
}

const TOPICS: Topic[] = [
  { hears: /\b(undo|revert|take (that|it) back)\b/, answer: () => ({ say: 'Press Undo below the change. That works for 15 minutes.' }) },
  { driver: true, answer: answerBack, hears: /\b(is|feels?|works?) (back|better|well|healthy|fine|ok) (again|now|today)|\b(works|working|drives|can work|can drive|back) again\b|\bback (to|at) work\b/ },
  { driver: true, answer: answerBack, hears: /\b(back|better)\b/, if: (t) => t.driver!.doing === 'Off today' && !/\bwhen\b/.test(t.q) },
  {
    driver: true, answer: answerSick,
    hears: /\b(sick|ill|unwell|hurt|injured|accident|crash(ed)?|broke|broken|breakdown|flat tire|puncture|absent|vacation|holiday|replace|without|day off|(is|has|goes|took|calls?|called) (off|out|in)|(cant|cannot|can not|wont|doesnt|isnt|not) (drive|driving|work|working|come|coming|make it|in today)|(go|goes|going|gone|went|sent?) home|takes? over|who (can |will |could |shall )?takes?|has to (go|leave|stop))\b/,
  },
  { hears: /\b(sick|ill|unwell|called in|took the day off)\b/, answer: ({ day }) => ({ say: `Who is it? Say for example “${first((ON_THE_ROAD(day)[0] ?? day.drivers[0])?.name ?? 'Sam')} is sick”.` }) },
  { hears: /\b(tell|text|texts|message|notify|inform|warn|sms|write|apologi[sz]e|let .* know|say sorry)\b/, answer: answerTell, if: (t) => !!t.driver || /\b(customers?|clients?|people|everyone|everybody|they|them|all|late|later|delay|waiting)\b/.test(t.q) },
  { hears: /\b(again|retry|reattempt|redeliver|second (try|attempt|chance)|another (try|attempt|go)|(not|wasnt|nobody|no one|noone|werent) (at )?(home|there|in)|missed)\b/, answer: answerAgain },
  { driver: true, hears: /\b(give|gives|move|hand|reassign|assign|switch|transfer|shift|take|takes)\b.*\b(to|by|take|takes|over|from)\b|\b(can|should|could|shall|may|let) (\w+ )?take\b|\btakes? (the|his|her|their) (order|stop|delivery|flowers)\b/, answer: answerGive },
  { driver: true, hears: /\b(reorder|re order|better order|best order|other order|change the order|faster|quicker|catch up|fix|optimi[sz]e|shorter|speed)\b/, answer: answerReorder },
  { hears: /\b(send (it|them|the (routes?|vans?|drivers?|plan|rounds?)|everybody|everyone|all)?\s?(out|off|away)?|let them go|get them going|release|start the (routes|vans|day))\b/, answer: answerSend },
  { hears: /\bhow many\b/, answer: (t) => (t.driver ? answerDriver(t) : answerDay(t)) },
  { hears: /\b(plan|planning|dispatch|schedule|organi[sz]e|distribute|assign|optimi[sz]e|make (the )?routes|build (the )?routes|(open|new|waiting) orders)\b/, answer: answerPlan },
  { hears: /\b(late|later|behind|delay|delays|delayed|trouble|problems?|wrong|worry|worried|urgent|attention|on time|in time|stuck|risk)\b/, answer: answerLate },
  { driver: true, hears: /\b(cancel|call off|scrap)\b/, answer: answerCancel },
  { driver: true, hears: /\b(call|phone|number|ring)\b/, answer: answerPhone },
  { hears: /\b(who|whos|which|anybody|anyone|somebody|drivers?)\b.*\b(free|available|idle|spare|has time|help)\b/, answer: answerFree },
];

const ASKS_FOR_AN_ORDER = /\b(when|what time|where|how long|got|get|gets|arrive|arrives|arrived|order|orders|delivery|delivered|flowers|for)\b/;
/** Only today is prepared, and no money. */
const NOT_TODAY = /\b(week|month|year|yesterday|earn(ed)?|money|revenue|cost|costs|price)\b/;
const TALKS_OF_TODAY = /\b(how|hows|status|today|day|summary|overview|report|update|progress|left|open|going|whats up|whats new|happening|happened|everything|all good|well|done|finished|delivered|orders|looks?)\b/;

function answerFor(t: Talk): Move {
  const topic = TOPICS.find((x) => (!x.driver || t.driver) && x.hears.test(t.q) && (x.if?.(t) ?? true));
  if (topic) return topic.answer(t);
  if (t.driver && !t.customer) return answerDriver(t);
  // What is left may be a customer: asked for like one, or nothing but the name.
  const likeAName = t.customer && t.customer.split(' ').length < 4;
  if (likeAName && (t.q.trim() === t.customer || ASKS_FOR_AN_ORDER.test(t.q))) return answerCustomer(t);
  if (t.driver) return answerDriver(t);
  if (TALKS_OF_TODAY.test(t.q) && !NOT_TODAY.test(t.q)) return answerDay(t);
  if (/\b(thanks?|thank you|great|perfect|nice|cool)\b/.test(t.q)) return { say: 'Any time.' };
  const hello = /\b(hi|hello|hey|good (morning|afternoon|evening))\b/.test(t.q);
  return { say: `${hello ? 'Hello.' : 'I have no answer to that one.'} Try ${canDo(t.day)}.` };
}

const HIM = /\b(he|hes|him|his|she|shes|her|hers|they|theyre|them|their|that driver|the driver)\b/;

function nextMove(messages: ProviderMessage[]): Move {
  const asked = messages.map((m) => m.role === 'user' && typeof m.content === 'string').lastIndexOf(true);
  const question = messages[asked].content as string;

  const names = new Map<string, string>();
  const results = new Map<string, { value?: unknown; why?: string }>();
  for (const { content } of messages.slice(asked + 1)) {
    if (typeof content === 'string') continue;
    for (const block of content) {
      if (block.type === 'tool_use') names.set(block.id, block.name);
      else if (block.type === 'tool_result') results.set(names.get(block.tool_use_id)!, read(block.content, block.is_error));
    }
  }

  const today = results.get('get_operational_summary');
  if (!today) return { use: ['get_operational_summary', {}] };
  if (!today.value) return { say: `I cannot see the day just now. ${today.why ?? ''}`.trim() };
  const day = today.value as DayInWords;

  // "Tell me who is late" tells nobody else.
  const q = plain(question).replace(/ (tell|show|give|write|text|let) me( know)? /, ' ');
  const drivers = named(question, day.drivers);
  const sameName = drivers.filter((d) => first(d.name) === first(drivers[0].name));
  if (sameName.length > 1) return { say: `Which ${first(drivers[0].name)}: ${list(sameName.map((d) => d.name)).replace(' and ', ' or ')}?` };
  // "Tell his customers": whoever was spoken of last.
  const spokenOf = () => messages.slice(0, asked).reverse().map((m) => (typeof m.content === 'string' ? named(m.content, day.drivers)[0] : undefined)).find(Boolean);
  const driver = drivers[0] ?? (HIM.test(q) ? spokenOf() : undefined);
  const to = drivers.find((d) => new RegExp(` to (the )?(van of )?${plain(first(d.name)).trim()}`).test(q)) ?? drivers[0];
  const driverWords = new Set(drivers.flatMap((d) => plain(d.name).trim().split(' ')));
  const customer = q.trim().split(' ').filter((w) => w.length > 1 && !USUAL.has(w) && !driverWords.has(w) && !driverWords.has(w.replace(/s$/, '')) && !drivers.some((d) => oneApart(w, plain(first(d.name)).trim()))).join(' ');
  return answerFor({ q, day, driver, to, customer, got: <T>(tool: string) => results.get(tool) as { value?: T; why?: string } | undefined });
}

function read(content: string, failed?: boolean): { value?: unknown; why?: string } {
  try {
    const value = JSON.parse(content) as { error?: string; message?: string };
    return failed ? { why: value.message ?? value.error } : { value };
  } catch {
    return { why: 'That was too much at once.' };
  }
}

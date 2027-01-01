import { z } from 'zod';
import { timePlan, type DayBoard, type Plan } from '@homer-io/shared/planning';
import type { AskCard } from '@homer-io/shared';
import { HttpError } from '../../errors.js';
import type { HandOver } from '../../../modules/dispatch/hand-over.js';
import { clock, far, first, list, many, minutes, of, type Shop } from '../words.js';
import type { NLOpsTool } from './types.js';

// What can be done. All of it waits for a yes: `preview` is the question, with
// what it would mean for customers and drivers, worked out on today's real data.
// `inputSchema` is what a model reads and `zodSchema` what is enforced: keep both in step.

const id = z.string().min(1);
const LATE = 5 * 60;
/** Below this, another order of the stops is not worth telling the driver. */
const WORTH_IT = 5 * 60_000;

interface Late { customer: string; minutes: number }

/** "Ada 12 min, Bruno 8 min and 3 more get it later than promised." */
function lateWarning(late: Late[]): string | undefined {
  if (late.length === 0) return undefined;
  const worst = [...late].sort((a, b) => b.minutes - a.minutes).map((l) => `${l.customer} ${minutes(l.minutes)}`);
  return `${late.length === 1 ? 'Later than promised' : `${late.length} later than promised`}: ${list(worst, 3)}.`;
}

const warn = (...texts: (string | false | undefined)[]) => texts.filter(Boolean).join(' ') || undefined;

// ---------- auto_dispatch ----------

interface PlanInWords {
  vans: { driver: string; stops: number; leaves: string; back: string; distance: string }[];
  late: Late[];
  withoutVan: string[];
  withoutPlace: string[];
}

function planInWords(board: DayBoard, plan: Plan, shop: Shop): PlanInWords {
  const origin = Date.parse(board.origin);
  const at = (seconds: number) => clock(new Date(origin + seconds * 1000), shop);
  const times = timePlan(board.problem, plan).filter((t) => t.stops.length > 0);
  return {
    vans: times.map((t) => ({ driver: board.vans[t.vanId].name, stops: t.stops.length, leaves: at(t.depart), back: at(t.back), distance: far(t.driveMeters / 1000, shop) })),
    late: times.flatMap((t) => t.stops).filter((s) => s.late > LATE).map((s) => ({ customer: board.stops[s.jobId].name, minutes: Math.round(s.late / 60) })),
    withoutVan: plan.left.map((o) => board.stops[o].name),
    withoutPlace: board.lost.map((o) => o.name),
  };
}

const autoDispatchSchema = z.object({
  maxOrdersPerRoute: z.number().int().positive().max(200).optional(),
  rearrange: z.boolean().optional(),
}).strict();

export const triggerAutoDispatch: NLOpsTool<z.infer<typeof autoDispatchSchema>, PlanInWords> = {
  name: 'auto_dispatch',
  description: 'Plan the day: give every order without a van one, and put the stops in the best order, keeping promised times, working hours and load limits. The drivers see nothing until it is sent out with send_out.',
  undoable: true,
  inputSchema: {
    type: 'object',
    properties: {
      maxOrdersPerRoute: { type: 'number', description: 'At most this many orders for one van (default: no limit)' },
      rearrange: { type: 'boolean', description: 'true: orders that have a van already may get another one. Routes the drivers see stay as they are.' },
    },
    required: [],
    additionalProperties: false,
  },
  zodSchema: autoDispatchSchema,
  riskLevel: 'destructive',
  requiredRole: 'dispatcher',
  doing: () => 'Planning',
  did: ({ vans }) => `Planned ${many(vans.reduce((n, v) => n + v.stops, 0), 'stop')} for ${list(vans.map((v) => first(v.driver)))}`,
  async preview(input, ctx) {
    const { loadDay } = await import('../../../modules/dispatch/day.js');
    const { findPlan } = await import('../../../modules/dispatch/service.js');
    const day = await loadDay(ctx.tenantId);
    const { board } = day;
    if (board.problem.jobs.length === 0) throw new HttpError(422, 'No order waits for a plan.');
    if (board.problem.vans.length === 0) throw new HttpError(422, 'No driver works today.');
    const waiting = board.plan.left.length;
    if (!waiting && !input.rearrange) throw new HttpError(422, 'Every order has a van already.');
    const plan = planInWords(board, await findPlan(ctx.tenantId, day, { maxStops: input.maxOrdersPerRoute, rearrange: input.rearrange }), ctx);
    return {
      title: input.rearrange ? 'Plan the day again' : `Plan ${many(waiting, 'order')}`,
      lines: [...plan.vans.map((v) => `${first(v.driver)}: ${many(v.stops, 'stop')}, back at ${v.back}`), ...(plan.late.length ? [] : [IN_TIME]), 'The drivers see it when you send it out'],
      warning: warn(lateWarning(plan.late), plan.withoutVan.length > 0 && `No van can take ${list(plan.withoutVan, 3)}.`,
        plan.withoutPlace.length > 0 && `Not on the map: ${list(plan.withoutPlace, 3)}.`),
      yes: 'Plan it',
    };
  },
  async execute(input, ctx) {
    const { planDay } = await import('../../../modules/dispatch/service.js');
    const { board, saved } = await planDay(ctx.tenantId, { maxStops: input.maxOrdersPerRoute, rearrange: input.rearrange }, ctx.userId);
    return planInWords(board, saved.plan, ctx);
  },
};

// ---------- send_out ----------

const nothingSchema = z.object({}).strict();
interface SentOut { routes: { driver: string; stops: number; leaves?: string }[] }

async function drafts(tenantId: string, shop: Shop): Promise<SentOut> {
  const { loadDay } = await import('../../../modules/dispatch/day.js');
  const { board, routes } = await loadDay(tenantId);
  return {
    routes: routes.filter((r) => r.status === 'draft' && r.driverId && r.totalStops > 0).map((r) => ({
      driver: board.vans[r.driverId!]?.name ?? r.name, stops: r.totalStops, leaves: r.plannedStartAt ? clock(r.plannedStartAt, shop) : undefined,
    })),
  };
}

export const sendOut: NLOpsTool<z.infer<typeof nothingSchema>, SentOut> = {
  name: 'send_out',
  description: 'Send the planned routes out: every driver sees the route on the phone and can leave. Plan first with auto_dispatch.',
  undoable: true,
  inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  zodSchema: nothingSchema,
  riskLevel: 'mutate',
  requiredRole: 'dispatcher',
  doing: () => 'Sending the routes out',
  did: ({ routes }) => `Sent ${list(routes.map((r) => first(r.driver)))} out`,
  async preview(_input, ctx) {
    const { routes } = await drafts(ctx.tenantId, ctx);
    if (routes.length === 0) throw new HttpError(422, 'No route waits to be sent out.');
    return {
      title: `Send out ${many(routes.length, 'route')}`,
      lines: [...routes.map((r) => `${first(r.driver)}: ${many(r.stops, 'stop')}${r.leaves ? `, leaves at ${r.leaves}` : ''}`), 'The drivers see it on their phones at once'],
      yes: 'Send out',
    };
  },
  async execute(_input, ctx) {
    const sent = await drafts(ctx.tenantId, ctx);
    const { sendOut: send } = await import('../../../modules/dispatch/service.js');
    await send(ctx.tenantId, undefined, ctx.userId);
    return sent;
  },
};

// ---------- take_driver_off ----------

const takeDriverOffSchema = z.object({ driverId: id, back: z.boolean().optional() }).strict();

interface HandedOver { takes: { driver: string; stops: string[]; back: string }[]; late: Late[]; left: string[]; parcelsBackAt?: string }
type DriverOff = HandedOver & { driver: string; works: boolean };

function handedOver(result: HandOver | null, shop: Shop): HandedOver {
  return {
    takes: (result?.takes ?? []).map((t) => ({ driver: t.driver, stops: t.stops, back: clock(t.back, shop) })),
    late: result?.late ?? [], left: result?.left ?? [],
    parcelsBackAt: result?.parcelsBack ? clock(result.parcelsBack, shop) : undefined,
  };
}

const takesLine = (t: HandedOver['takes'][number]) => `${first(t.driver)} takes ${many(t.stops.length, 'stop')}, back at ${t.back}`;
const IN_TIME = 'Nobody gets it late';
const notTaken = (left: string[]) => left.length > 0 && `Nobody can take ${list(left, 3)}. ${left.length === 1 ? 'That order goes' : 'They go'} back to the orders to plan.`;

async function nameOf(tenantId: string, driverId: string): Promise<string> {
  const { getDriver } = await import('../../../modules/fleet/service.js');
  return (await getDriver(tenantId, driverId)).name;
}

export const takeDriverOff: NLOpsTool<z.infer<typeof takeDriverOffSchema>, DriverOff> = {
  name: 'take_driver_off',
  description: 'A driver cannot work today, such as somebody who is sick. The other drivers take the stops that are left, also those of a round on the road, each at the best place. With back=true the driver works again today.',
  undoable: true,
  inputSchema: {
    type: 'object',
    properties: {
      driverId: { type: 'string', description: 'The driver who cannot work' },
      back: { type: 'boolean', description: 'true: this driver works again' },
    },
    required: ['driverId'],
    additionalProperties: false,
  },
  zodSchema: takeDriverOffSchema,
  riskLevel: 'destructive',
  requiredRole: 'dispatcher',
  doing: ({ back }) => (back ? 'Putting the driver back' : 'Handing the stops over'),
  did: ({ driver, works, takes }) => (works ? `${first(driver)} works again today`
    : takes.length ? `${first(driver)} is off, ${list(takes.map((t) => first(t.driver)))} ${takes.length === 1 ? 'takes' : 'take'} over` : `${first(driver)} is off today`),
  async preview({ driverId, back }, ctx) {
    const name = first(await nameOf(ctx.tenantId, driverId));
    if (back) return { title: `${name} works again today`, lines: [`${name} can get stops again, what the others took stays with them`], yes: `Put ${name} back` };
    const { stopsToCome, previewHandOver } = await import('../../../modules/dispatch/hand-over.js');
    const ids = await stopsToCome(ctx.tenantId, driverId);
    if (ids.length === 0) return { title: `${name} is off today`, lines: ['There is nothing to hand over'], yes: `Take ${name} off` };
    const found = handedOver(await previewHandOver(ctx.tenantId, { ids, except: driverId }), ctx);
    return {
      title: `${name} is off, ${many(ids.length, 'stop')} to hand over`,
      lines: [...(found.parcelsBackAt ? [`${name} brings the parcels back to the shop by ${found.parcelsBackAt}`] : []), ...found.takes.map(takesLine), ...(found.takes.length && !found.late.length ? [IN_TIME] : [])],
      warning: warn(lateWarning(found.late), notTaken(found.left)),
      yes: found.takes.length ? 'Hand over' : `Take ${name} off`,
    };
  },
  async execute({ driverId, back }, ctx) {
    const driver = await nameOf(ctx.tenantId, driverId);
    if (back) {
      const { setVanDay } = await import('../../../modules/dispatch/service.js');
      await setVanDay(ctx.tenantId, driverId, 'usual');
      return { driver, works: true, ...handedOver(null, ctx) };
    }
    const { driverOff } = await import('../../../modules/dispatch/hand-over.js');
    return { driver, works: false, ...handedOver(await driverOff(ctx.tenantId, driverId, ctx.userId), ctx) };
  },
};

// ---------- move_stops ----------

const moveStopsSchema = z.object({ orderIds: z.array(id).min(1).max(100), driverId: id }).strict();

export const moveStops: NLOpsTool<z.infer<typeof moveStopsSchema>, HandedOver & { driver: string }> = {
  name: 'move_stops',
  description: 'Give orders to a driver, each at the best place in the route. For orders that wait for a plan as well as for those another driver has now.',
  undoable: true,
  inputSchema: {
    type: 'object',
    properties: {
      orderIds: { type: 'array', items: { type: 'string' }, description: 'The orders' },
      driverId: { type: 'string', description: 'Who gets them' },
    },
    required: ['orderIds', 'driverId'],
    additionalProperties: false,
  },
  zodSchema: moveStopsSchema,
  riskLevel: 'destructive',
  requiredRole: 'dispatcher',
  doing: () => 'Handing the stops over',
  did: ({ driver, takes }) => (takes.length ? `${first(driver)} takes ${takes[0].stops.length > 2 ? many(takes[0].stops.length, 'stop') : `it to ${list(takes[0].stops)}`}` : `${first(driver)} could not take it`),
  async preview({ orderIds, driverId }, ctx) {
    const { previewHandOver } = await import('../../../modules/dispatch/hand-over.js');
    const [name, result] = await Promise.all([nameOf(ctx.tenantId, driverId), previewHandOver(ctx.tenantId, { ids: orderIds, to: driverId })]);
    const found = handedOver(result, ctx);
    if (found.takes.length === 0) throw new HttpError(422, `${first(name)} cannot take that today.`);
    return {
      title: `${first(name)} takes the ${orderIds.length === 1 ? 'order' : 'orders'} for ${list(found.takes[0].stops, 2)}`,
      lines: [...(found.parcelsBackAt ? [`The parcels come back to the shop by ${found.parcelsBackAt}`] : []), `${first(name)} is back at ${found.takes[0].back}`, ...(found.late.length ? [] : [IN_TIME])],
      warning: warn(lateWarning(found.late), notTaken(found.left)),
      yes: 'Hand over',
    };
  },
  async execute({ orderIds, driverId }, ctx) {
    const { handOver } = await import('../../../modules/dispatch/hand-over.js');
    const driver = await nameOf(ctx.tenantId, driverId);
    return { driver, ...handedOver(await handOver(ctx.tenantId, { ids: orderIds, to: driverId }, ctx.userId), ctx) };
  },
};

// ---------- optimize_route ----------

const optimizeRouteSchema = z.object({ routeId: id }).strict();
interface Reordered { route: string; visits: { customer: string; arrives: string; minutesLate?: number }[] }

async function roundName(tenantId: string, routeId: string): Promise<string> {
  const { getRoute } = await import('../../../modules/routes/service.js');
  const route = await getRoute(tenantId, routeId);
  return route.driverId ? `${of(first(await nameOf(tenantId, route.driverId)))} round` : route.name;
}

export const optimizeRoute: NLOpsTool<z.infer<typeof optimizeRouteSchema>, Reordered> = {
  name: 'optimize_route',
  description: 'Put the stops one route still has in the best order, so that promised times are kept. Also for a round on the road. This is what helps first when somebody would get it late.',
  undoable: true,
  inputSchema: {
    type: 'object',
    properties: {
      routeId: { type: 'string', description: 'The route UUID' },
    },
    required: ['routeId'],
    additionalProperties: false,
  },
  zodSchema: optimizeRouteSchema,
  riskLevel: 'mutate',
  requiredRole: 'dispatcher',
  doing: () => 'Changing the order',
  did: ({ route }) => `Changed the order of ${route}`,
  async preview({ routeId }, ctx) {
    const { betterOrder } = await import('../../../modules/dispatch/one-route.js');
    const [name, better] = await Promise.all([roundName(ctx.tenantId, routeId), betterOrder(ctx.tenantId, routeId)]);
    if (!better) throw new HttpError(422, `${name} is in the best order already.`);
    const lateNow = better.before.filter((v) => v.late * 60 > LATE);
    const lateThen = better.after.filter((v) => v.late * 60 > LATE);
    const helped = lateNow.map((v) => better.after.find((a) => a.customer === v.customer)!).filter((a, i) => lateNow[i].at.getTime() - a.at.getTime() >= WORTH_IT);
    // A shorter way is no help to somebody who waits.
    if (lateNow.length && !helped.length) throw new HttpError(422, `No other order of ${name} gets there much sooner.`);
    const others = lateThen.filter((v) => !helped.some((h) => h.customer === v.customer));
    const next = better.after[0];
    const shorter = Math.round(better.saves) > 200 && `${far(better.saves / 1000, ctx)} less to drive`;
    return {
      title: `Change the order of ${name}`,
      lines: [
        ...helped.map((v) => `${v.customer} gets it at ${clock(v.at, ctx)}, ${v.late * 60 > LATE ? `${minutes(v.late)} late` : 'in time'}`),
        ...(next.customer === better.before[0].customer || helped.some((v) => v.customer === next.customer) ? [] : [`The next stop is ${next.customer}`]),
        ...(shorter ? [shorter] : []),
        ...(others.length === 0 && helped.length ? ['Nobody else gets it late'] : others.length === 0 ? [IN_TIME] : []),
      ],
      warning: lateWarning(others.map((v) => ({ customer: v.customer, minutes: v.late }))),
      yes: 'Change it',
    };
  },
  async execute({ routeId }, ctx) {
    const { optimizeRoute: order } = await import('../../../modules/routes/service.js');
    await order(ctx.tenantId, routeId);
    const { getToday } = await import('../../../modules/dashboard/today.js');
    const stops = (await getToday(ctx.tenantId)).vans.find((v) => v.round?.id === routeId)?.round?.stops ?? [];
    return {
      route: await roundName(ctx.tenantId, routeId),
      visits: stops.flatMap((s) => (s.arrives ? [{ customer: s.name, arrives: clock(s.arrives, ctx), minutesLate: s.late || undefined }] : [])),
    };
  },
};

// ---------- cancel_route ----------

const cancelRouteSchema = z.object({ routeId: id }).strict();

export const cancelRoute: NLOpsTool<z.infer<typeof cancelRouteSchema>, { route: string; stops: number }> = {
  name: 'cancel_route',
  description: 'Call a route off. Its stops go back to the orders to plan. When the driver cannot work, use take_driver_off.',
  undoable: true,
  inputSchema: {
    type: 'object',
    properties: {
      routeId: { type: 'string', description: 'The route UUID' },
    },
    required: ['routeId'],
    additionalProperties: false,
  },
  zodSchema: cancelRouteSchema,
  riskLevel: 'destructive',
  requiredRole: 'dispatcher',
  doing: () => 'Calling the route off',
  did: ({ route }) => `Called off ${route}`,
  async preview({ routeId }, ctx) {
    const { getRoute } = await import('../../../modules/routes/service.js');
    const [name, route] = await Promise.all([roundName(ctx.tenantId, routeId), getRoute(ctx.tenantId, routeId)]);
    if (route.status === 'completed' || route.status === 'cancelled') throw new HttpError(422, `${name} is over already.`);
    const open = route.orders.filter((o) => ['received', 'assigned', 'in_transit'].includes(o.status)).length;
    return { title: `Call off ${name}`, lines: [`${many(open, 'stop')} ${open === 1 ? 'goes' : 'go'} back to the orders to plan`], yes: 'Call it off' };
  },
  async execute({ routeId }, ctx) {
    const { getRoute, transitionRouteStatus } = await import('../../../modules/routes/service.js');
    const [route, { orders }] = await Promise.all([roundName(ctx.tenantId, routeId), getRoute(ctx.tenantId, routeId)]);
    await transitionRouteStatus(ctx.tenantId, routeId, 'cancelled', ctx.userId);
    return { route, stops: orders.length };
  },
};

// ---------- update_order_status ----------

const ENDS = { Delivered: 'delivered', 'Not delivered': 'failed', 'Not coming': 'returned' } as const;
type End = keyof typeof ENDS;

const updateOrderStatusSchema = z.object({
  orderId: id,
  state: z.enum(Object.keys(ENDS) as [End, ...End[]]),
  reason: z.string().max(200).optional(),
}).strict();

async function customerOf(tenantId: string, orderId: string) {
  const { getOrder } = await import('../../../modules/orders/service.js');
  return getOrder(tenantId, orderId);
}

export const updateOrderStatus: NLOpsTool<z.infer<typeof updateOrderStatusSchema>, { customer: string; state: End }> = {
  name: 'update_order_status',
  description: 'Write down how an order ended when the driver did not: delivered, not delivered with the reason, or not coming any more.',
  undoable: true,
  inputSchema: {
    type: 'object',
    properties: {
      orderId: { type: 'string', description: 'The order UUID' },
      state: { type: 'string', enum: Object.keys(ENDS), description: 'How it ended' },
      reason: { type: 'string', description: 'Why it was not delivered' },
    },
    required: ['orderId', 'state'],
    additionalProperties: false,
  },
  zodSchema: updateOrderStatusSchema,
  riskLevel: 'mutate',
  requiredRole: 'dispatcher',
  doing: () => 'Writing it down',
  did: ({ customer, state }) => `${customer}: ${state.toLowerCase()}`,
  async preview({ orderId, state, reason }, ctx) {
    const { recipientName, status } = await customerOf(ctx.tenantId, orderId);
    if (status === ENDS[state]) throw new HttpError(422, `${recipientName} is ${state.toLowerCase()} already.`);
    return { title: `${recipientName}: ${state.toLowerCase()}`, lines: reason ? [reason] : [], yes: 'Write it down' };
  },
  async execute({ orderId, state, reason }, ctx) {
    const order = await customerOf(ctx.tenantId, orderId);
    const status = ENDS[state];
    // On a round the stop is ended as the driver's phone would do it, so that the round goes on.
    if (order.status === 'in_transit' && order.routeId && status !== 'returned') {
      const { completeStop } = await import('../../../modules/routes/service.js');
      await completeStop(ctx.tenantId, order.routeId, orderId, { status, failureReason: reason }, ctx.userId);
    } else {
      const { updateOrderStatus: update } = await import('../../../modules/orders/service.js');
      await update(ctx.tenantId, orderId, { status, failureReason: reason });
    }
    return { customer: order.recipientName, state };
  },
};

// ---------- deliver_again ----------

const deliverAgainSchema = z.object({ orderIds: z.array(id).min(1).max(50) }).strict();

export const deliverAgain: NLOpsTool<z.infer<typeof deliverAgainSchema>, { customers: string[] }> = {
  name: 'deliver_again',
  description: 'Try again where nobody was home or it could not be delivered. The orders go back to the orders to plan.',
  undoable: true,
  inputSchema: {
    type: 'object',
    properties: {
      orderIds: { type: 'array', items: { type: 'string' }, description: 'Orders that were not delivered' },
    },
    required: ['orderIds'],
    additionalProperties: false,
  },
  zodSchema: deliverAgainSchema,
  riskLevel: 'mutate',
  requiredRole: 'dispatcher',
  doing: () => 'Putting it back',
  did: ({ customers }) => `${list(customers, 3)} ${customers.length === 1 ? 'is' : 'are'} back among the orders to plan`,
  async preview({ orderIds }, ctx) {
    const found = await Promise.all(orderIds.map((o) => customerOf(ctx.tenantId, o)));
    const other = found.find((o) => o.status !== 'failed' && o.status !== 'returned');
    if (other) throw new HttpError(422, `${other.recipientName} does not wait for another try.`);
    return {
      title: `Try ${list(found.map((o) => o.recipientName), 3)} again`,
      lines: [`${found.length === 1 ? 'The order goes' : 'The orders go'} back to those to plan, without a promised time`],
      yes: 'Try again',
    };
  },
  async execute({ orderIds }, ctx) {
    const { deliverAgain: again } = await import('../../../modules/orders/service.js');
    const customers: string[] = [];
    for (const orderId of orderIds) customers.push((await again(ctx.tenantId, orderId, ctx.userId)).recipientName);
    return { customers };
  },
};

// ---------- text_running_late ----------

const textRunningLateSchema = z.object({ driverId: id }).strict();

export const textRunningLate: NLOpsTool<z.infer<typeof textRunningLateSchema>, { driver: string; sent: string[]; cannotReach: string[] }> = {
  name: 'text_running_late',
  description: 'Tell everybody who still waits for a driver that it gets later, each with the new time. A text, or an e-mail where there is no phone number.',
  inputSchema: {
    type: 'object',
    properties: {
      driverId: { type: 'string', description: 'The driver they wait for' },
    },
    required: ['driverId'],
    additionalProperties: false,
  },
  zodSchema: textRunningLateSchema,
  riskLevel: 'mutate',
  requiredRole: 'dispatcher',
  doing: () => 'Sending the messages',
  did: ({ driver, sent }) => `Told ${many(sent.length, 'customer')} of ${first(driver)}`,
  async preview({ driverId }, ctx): Promise<AskCard> {
    const { lateNews } = await import('../../../modules/customer-notifications/service.js');
    const { driver, messages, cannotReach } = await lateNews(ctx.tenantId, driverId);
    if (messages.length === 0) throw new HttpError(422, cannotReach.length ? `${list(cannotReach, 3)} left no phone number.` : `Nobody waits for ${first(driver)}.`);
    const [one] = messages;
    return {
      title: `Tell ${many(messages.length, 'customer')} of ${first(driver)}`,
      lines: [`“${one.body.replace(/\s*See where it is:.*$/, '')}”`, messages.length > 1 ? 'Each with their own time and a link to follow it' : 'With a link to follow it'],
      warning: cannotReach.length ? `No phone number for ${list(cannotReach, 3)}.` : undefined,
      yes: messages.length === 1 ? 'Send it' : `Send ${messages.length}`,
    };
  },
  async execute({ driverId }, ctx) {
    const { sendLateNews } = await import('../../../modules/customer-notifications/service.js');
    const { driver, sent, cannotReach } = await sendLateNews(ctx.tenantId, driverId);
    if (sent.length === 0) throw new HttpError(402, 'The messages of this month are used up. Nothing was sent.');
    return { driver, sent, cannotReach };
  },
};

// ---------- send_customer_notification ----------

const TRIGGERS = ['order_assigned', 'driver_en_route', 'delivery_approaching', 'delivered', 'failed'] as const;
const NEWS: Record<(typeof TRIGGERS)[number], string> = {
  order_assigned: 'planned', driver_en_route: 'on the way', delivery_approaching: 'almost there', delivered: 'delivered', failed: 'not delivered',
};
const sendCustomerNotificationSchema = z.object({ orderId: id, trigger: z.enum(TRIGGERS) }).strict();

export const sendCustomerNotification: NLOpsTool<z.infer<typeof sendCustomerNotificationSchema>, { customer: string }> = {
  name: 'send_customer_notification',
  description: 'Send one customer the message the shop has written for a moment of the delivery (Settings, Notifications). For "it gets later" use text_running_late.',
  inputSchema: {
    type: 'object',
    properties: {
      orderId: { type: 'string', description: 'The order UUID' },
      trigger: { type: 'string', enum: [...TRIGGERS], description: 'Which message' },
    },
    required: ['orderId', 'trigger'],
    additionalProperties: false,
  },
  zodSchema: sendCustomerNotificationSchema,
  riskLevel: 'mutate',
  requiredRole: 'dispatcher',
  doing: () => 'Sending the message',
  did: ({ customer }) => `Wrote to ${customer}`,
  async preview({ orderId, trigger }, ctx) {
    const { recipientName } = await customerOf(ctx.tenantId, orderId);
    return { title: `Write to ${recipientName}`, lines: [`Your message for “${NEWS[trigger]}”`], yes: 'Send it' };
  },
  async execute({ orderId, trigger }, ctx) {
    const { recipientName } = await customerOf(ctx.tenantId, orderId);
    const { enqueueCustomerNotification } = await import('../../../modules/customer-notifications/service.js');
    await enqueueCustomerNotification(ctx.tenantId, orderId, trigger);
    return { customer: recipientName };
  },
};

// `any`: each tool has an input and a result of its own, and the registry parses the input before it gets there.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const mutationTools: NLOpsTool<any, any>[] = [
  triggerAutoDispatch,
  sendOut,
  takeDriverOff,
  moveStops,
  optimizeRoute,
  cancelRoute,
  updateOrderStatus,
  deliverAgain,
  textRunningLate,
  sendCustomerNotification,
];

import { z } from 'zod';
import { orderStatusEnum, stateWord, type OrderStatus } from '@homer-io/shared';
import type { NLOpsTool, ToolContext } from './types.js';
import { dayInWords, driverInWords, ordersInWords, type DayInWords, type DriverInWords, type OrderInWords } from './day.js';
import { clock, far, first, many, of, type Shop } from '../words.js';

// What can be looked up. Nothing here changes anything, so nobody is asked.
// `inputSchema` is what a model reads and `zodSchema` what is enforced: keep both in step.

const paginationShape = {
  page: z.number().int().positive().optional(),
  limit: z.number().int().positive().max(50).optional(),
};

const rangeEnum = z.enum(['7d', '30d', '90d']).optional();
const DAYS = { '7d': 'last 7 days', '30d': 'last 30 days', '90d': 'last 90 days' };

const emptyInputSchema = z.object({}).strict();
type EmptyInput = z.infer<typeof emptyInputSchema>;

async function today(ctx: ToolContext) {
  const { getToday } = await import('../../../modules/dashboard/today.js');
  return getToday(ctx.tenantId);
}

/** Distances are kept in kilometers and told in the shop's units. */
function inUnits(value: unknown, shop: Shop): unknown {
  if (Array.isArray(value)) return value.map((v) => inUnits(v, shop));
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => (k === 'totalDistance' && typeof v === 'number' ? ['distance', far(v, shop)] : [k, inUnits(v, shop)])));
}

// ---------- get_operational_summary ----------

export const getOperationalSummary: NLOpsTool<EmptyInput, DayInWords> = {
  name: 'get_operational_summary',
  description: 'Today as it stands: every driver with what they do now and their next stop, who gets it late, who was not home, how many orders wait for a plan, and which routes are not sent out yet. Call this first.',
  inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  zodSchema: emptyInputSchema,
  riskLevel: 'read',
  requiredRole: 'driver',
  doing: () => 'Looking at today’s rounds',
  did: () => 'Looked at today’s rounds',
  execute: async (_input, ctx) => dayInWords(await today(ctx), ctx),
};

// ---------- search_orders ----------

const ORDER_WORDS = orderStatusEnum.options.map(stateWord) as [string, ...string[]];
const stateOf = (word?: string): OrderStatus | undefined => orderStatusEnum.options.find((s) => stateWord(s) === word);

const searchOrdersSchema = z.object({
  search: z.string().optional(),
  state: z.enum(ORDER_WORDS).optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  ...paginationShape,
}).strict();
type SearchOrdersInput = z.infer<typeof searchOrdersSchema>;

export const searchOrders: NLOpsTool<SearchOrdersInput, { orders: OrderInWords[]; total: number }> = {
  name: 'search_orders',
  description: 'Find orders by the name of the customer, by state, or by the day they came in, the open ones first. Says for each who brings it and when it arrives.',
  inputSchema: {
    type: 'object',
    properties: {
      search: { type: 'string', description: 'The customer\'s name or a part of it' },
      state: { type: 'string', enum: ORDER_WORDS, description: 'Only orders in this state' },
      dateFrom: { type: 'string', description: 'Came in from this day (YYYY-MM-DD)' },
      dateTo: { type: 'string', description: 'Came in until this day (YYYY-MM-DD)' },
      page: { type: 'number', description: 'Page number (default 1)' },
      limit: { type: 'number', description: 'Results per page (default 20, max 50)' },
    },
    required: [],
    additionalProperties: false,
  },
  zodSchema: searchOrdersSchema,
  riskLevel: 'read',
  requiredRole: 'dispatcher',
  doing: ({ search }) => (search ? `Looking for ${search}` : 'Looking through the orders'),
  did: ({ total }, { search }) => `Found ${total ? many(total, 'order') : 'no order'}${search ? ` for ${search}` : ''}`,
  async execute(input, ctx) {
    const { listOrders } = await import('../../../modules/orders/service.js');
    const [found, day] = await Promise.all([
      listOrders(ctx.tenantId, { page: input.page ?? 1, limit: Math.min(input.limit ?? 20, 50) }, stateOf(input.state), input.search, input.dateFrom, input.dateTo, 'status', 'asc'),
      today(ctx),
    ]);
    return { orders: await ordersInWords(found.items, day, ctx), total: found.total };
  },
};

// ---------- get_order_details ----------

const getOrderDetailsSchema = z.object({
  orderId: z.string().min(1),
}).strict();
type GetOrderDetailsInput = z.infer<typeof getOrderDetailsSchema>;

export const getOrderDetails: NLOpsTool<GetOrderDetailsInput, OrderInWords & Record<string, unknown>> = {
  name: 'get_order_details',
  description: 'One order in full: where it goes, what was promised, who brings it and when, phone number and notes.',
  inputSchema: {
    type: 'object',
    properties: {
      orderId: { type: 'string', description: 'The order UUID' },
    },
    required: ['orderId'],
    additionalProperties: false,
  },
  zodSchema: getOrderDetailsSchema,
  riskLevel: 'read',
  requiredRole: 'dispatcher',
  doing: () => 'Looking at the order',
  did: (order) => `Looked at the order for ${order.customer}`,
  async execute(input, ctx) {
    const { getOrder } = await import('../../../modules/orders/service.js');
    const [order, day] = await Promise.all([getOrder(ctx.tenantId, input.orderId), today(ctx)]);
    const [words] = await ordersInWords([order], day, ctx);
    return {
      ...words,
      phone: order.recipientPhone ?? undefined, email: order.recipientEmail ?? undefined, note: order.notes ?? undefined,
      parcels: order.packageCount, cameIn: clock(order.createdAt, ctx), sender: order.senderName ?? undefined,
    };
  },
};

// ---------- routes ----------

const ROUTE_WORDS = { draft: 'Not sent out', planned: 'Sent out', in_progress: 'On the road', completed: 'Done', cancelled: 'Called off' } as const;
type RouteState = keyof typeof ROUTE_WORDS;
const ROUTE_STATES = Object.keys(ROUTE_WORDS) as RouteState[];

interface RouteInWords { routeId: string; name: string; state: string; driver?: string; stops: number; stopsDone: number; distance?: string; leaves?: string; back?: string }

function routeInWords(r: { id: string; name: string; status: RouteState; driverId: string | null; totalStops: number; completedStops: number; totalDistance: string | null; plannedStartAt: Date | null; plannedEndAt: Date | null }, names: Map<string, string>, shop: Shop): RouteInWords {
  return {
    routeId: r.id, name: r.name, state: ROUTE_WORDS[r.status], driver: r.driverId ? names.get(r.driverId) : undefined,
    stops: r.totalStops, stopsDone: r.completedStops, distance: r.totalDistance ? far(Number(r.totalDistance), shop) : undefined,
    leaves: r.plannedStartAt ? clock(r.plannedStartAt, shop) : undefined, back: r.plannedEndAt ? clock(r.plannedEndAt, shop) : undefined,
  };
}

const getRouteDetailsSchema = z.object({
  routeId: z.string().min(1),
}).strict();
type GetRouteDetailsInput = z.infer<typeof getRouteDetailsSchema>;

export const getRouteDetails: NLOpsTool<GetRouteDetailsInput, RouteInWords & { orders: OrderInWords[] }> = {
  name: 'get_route_details',
  description: 'One route with its driver, its stops in their order, when each is reached, and how far it is.',
  inputSchema: {
    type: 'object',
    properties: {
      routeId: { type: 'string', description: 'The route UUID' },
    },
    required: ['routeId'],
    additionalProperties: false,
  },
  zodSchema: getRouteDetailsSchema,
  riskLevel: 'read',
  requiredRole: 'driver',
  doing: () => 'Looking at the route',
  did: (route) => `Looked at ${route.name}`,
  async execute(input, ctx) {
    const { getRoute } = await import('../../../modules/routes/service.js');
    const [route, day] = await Promise.all([getRoute(ctx.tenantId, input.routeId), today(ctx)]);
    const names = new Map(day.vans.map((v) => [v.id, v.name]));
    return { ...routeInWords(route, names, ctx), orders: await ordersInWords(route.orders, day, ctx) };
  },
};

const listRoutesSchema = z.object({
  state: z.enum(ROUTE_STATES.map((s) => ROUTE_WORDS[s]) as [string, ...string[]]).optional(),
  ...paginationShape,
}).strict();
type ListRoutesInput = z.infer<typeof listRoutesSchema>;

export const listRoutes: NLOpsTool<ListRoutesInput, { routes: RouteInWords[]; total: number }> = {
  name: 'list_routes',
  description: 'The routes, the newest first, with driver, stops and distance. Can show only those in one state.',
  inputSchema: {
    type: 'object',
    properties: {
      state: { type: 'string', enum: Object.values(ROUTE_WORDS), description: 'Only routes in this state' },
      page: { type: 'number', description: 'Page number (default 1)' },
      limit: { type: 'number', description: 'Results per page (default 20, max 50)' },
    },
    required: [],
    additionalProperties: false,
  },
  zodSchema: listRoutesSchema,
  riskLevel: 'read',
  requiredRole: 'dispatcher',
  doing: () => 'Looking at the routes',
  did: ({ total }) => `Looked at ${many(total, 'route')}`,
  async execute(input, ctx) {
    const { listRoutes: listRoutesFn } = await import('../../../modules/routes/service.js');
    const [found, day] = await Promise.all([
      listRoutesFn(ctx.tenantId, { page: input.page ?? 1, limit: Math.min(input.limit ?? 20, 50) }, ROUTE_STATES.find((s) => ROUTE_WORDS[s] === input.state)),
      today(ctx),
    ]);
    const names = new Map(day.vans.map((v) => [v.id, v.name]));
    return { routes: found.items.map((r) => routeInWords(r, names, ctx)), total: found.total };
  },
};

// ---------- find_driver ----------

const findDriverSchema = z.object({
  search: z.string().min(1),
}).strict();
type FindDriverInput = z.infer<typeof findDriverSchema>;

export const findDriver: NLOpsTool<FindDriverInput, { drivers: DriverInWords[] }> = {
  name: 'find_driver',
  description: 'A driver by name: what they do now, where they are going, the stops to come with their times, and the phone number.',
  inputSchema: {
    type: 'object',
    properties: {
      search: { type: 'string', description: 'The driver\'s name or a part of it' },
    },
    required: ['search'],
    additionalProperties: false,
  },
  zodSchema: findDriverSchema,
  riskLevel: 'read',
  requiredRole: 'dispatcher',
  doing: ({ search }) => `Looking up ${search}`,
  did: ({ drivers }, { search }) => (drivers.length === 0 ? `Found no driver called ${search}`
    : drivers.length > 1 ? `Found ${many(drivers.length, 'driver')} called ${search}`
      : drivers[0].routeId ? `Looked up ${of(first(drivers[0].name))} round` : `Looked up ${first(drivers[0].name)}`),
  async execute({ search }, ctx) {
    const { vans } = await today(ctx);
    const wanted = search.trim().toLowerCase();
    return { drivers: vans.filter((v) => v.name.toLowerCase().includes(wanted)).map((v) => driverInWords(v, ctx)) };
  },
};

// ---------- get_driver_performance ----------

const rangeInputSchema = z.object({
  range: rangeEnum,
}).strict();
type RangeInput = z.infer<typeof rangeInputSchema>;

export const getDriverPerformance: NLOpsTool<RangeInput> = {
  name: 'get_driver_performance',
  description: 'Get performance metrics for all drivers: deliveries completed, on-time rate, average stops per route. Supports time ranges: 7d, 30d, 90d.',
  inputSchema: {
    type: 'object',
    properties: {
      range: { type: 'string', enum: ['7d', '30d', '90d'], description: 'Time range (default 7d)' },
    },
    required: [],
    additionalProperties: false,
  },
  zodSchema: rangeInputSchema,
  riskLevel: 'read',
  requiredRole: 'dispatcher',
  doing: () => 'Comparing the drivers',
  did: () => 'Compared the drivers',
  async execute(input, ctx: ToolContext) {
    const { getDriverPerformance: getPerf } = await import('../../../modules/analytics/service.js');
    return inUnits(await getPerf(ctx.tenantId, input.range ?? '7d'), ctx);
  },
};

// ---------- get_analytics ----------

export const getAnalytics: NLOpsTool<RangeInput> = {
  name: 'get_analytics',
  description: 'Get fleet KPIs: total orders, deliveries, on-time rate, average route time, failed delivery rate. Supports time ranges: 7d, 30d, 90d.',
  inputSchema: {
    type: 'object',
    properties: {
      range: { type: 'string', enum: ['7d', '30d', '90d'], description: 'Time range (default 7d)' },
    },
    required: [],
    additionalProperties: false,
  },
  zodSchema: rangeInputSchema,
  riskLevel: 'read',
  requiredRole: 'dispatcher',
  doing: ({ range }) => `Looking at the ${DAYS[range ?? '7d']}`,
  did: (_, { range }) => `Looked at the ${DAYS[range ?? '7d']}`,
  async execute(input, ctx: ToolContext) {
    const { getAnalyticsOverview } = await import('../../../modules/analytics/service.js');
    return inUnits(await getAnalyticsOverview(ctx.tenantId, input.range ?? '7d'), ctx);
  },
};

// ---------- get_address_intelligence ----------

const getAddressIntelligenceInputSchema = z.object({
  addressHash: z.string().min(1),
}).strict();
type GetAddressIntelligenceInput = z.infer<typeof getAddressIntelligenceInputSchema>;

export const getAddressIntelligenceTool: NLOpsTool<GetAddressIntelligenceInput> = {
  name: 'get_address_intelligence',
  description: 'Look up delivery intelligence for an address. Returns learned service times, success/failure rates, hourly patterns, access instructions, parking notes, and failure reasons. Search by address hash.',
  inputSchema: {
    type: 'object',
    properties: {
      addressHash: { type: 'string', description: 'SHA-256 hash of normalized address' },
    },
    required: ['addressHash'],
    additionalProperties: false,
  },
  zodSchema: getAddressIntelligenceInputSchema,
  riskLevel: 'read',
  requiredRole: 'dispatcher',
  doing: () => 'Looking at earlier deliveries there',
  did: () => 'Looked at earlier deliveries there',
  async execute(input, ctx: ToolContext) {
    const { getAddressIntelligence } = await import('../../../modules/intelligence/service.js');
    return getAddressIntelligence(ctx.tenantId, input.addressHash);
  },
};

// ---------- get_intelligence_insights ----------

export const getIntelligenceInsightsTool: NLOpsTool<EmptyInput> = {
  name: 'get_intelligence_insights',
  description: 'Get dashboard-level intelligence insights: top failure addresses, most-learned addresses, delivery tracking stats, and overall learning metrics.',
  inputSchema: {
    type: 'object',
    properties: {},
    required: [],
    additionalProperties: false,
  },
  zodSchema: emptyInputSchema,
  riskLevel: 'read',
  requiredRole: 'dispatcher',
  doing: () => 'Looking at difficult addresses',
  did: () => 'Looked at difficult addresses',
  async execute(_input, ctx: ToolContext) {
    const { getInsights } = await import('../../../modules/intelligence/service.js');
    return getInsights(ctx.tenantId);
  },
};

// ---------- get_route_risk ----------

const getRouteRiskInputSchema = z.object({
  routeId: z.string().min(1),
}).strict();
type GetRouteRiskInput = z.infer<typeof getRouteRiskInputSchema>;

export const getRouteRiskTool: NLOpsTool<GetRouteRiskInput> = {
  name: 'get_route_risk',
  description: 'Get risk scores (0-100) for all stops on a route. Identifies high-risk deliveries based on address failure rate, delivery hour, time windows, and driver history.',
  inputSchema: {
    type: 'object',
    properties: {
      routeId: { type: 'string', description: 'Route UUID' },
    },
    required: ['routeId'],
    additionalProperties: false,
  },
  zodSchema: getRouteRiskInputSchema,
  riskLevel: 'read',
  requiredRole: 'dispatcher',
  doing: () => 'Looking for difficult stops',
  did: () => 'Looked for difficult stops',
  async execute(input, ctx: ToolContext) {
    const { getRouteRisk } = await import('../../../modules/intelligence/service.js');
    return getRouteRisk(ctx.tenantId, input.routeId);
  },
};

// ---------- get_analytics_deep ----------

export const getAnalyticsDeep: NLOpsTool<RangeInput> = {
  name: 'get_analytics_deep',
  description: 'Get comprehensive analytics: enriched overview with sparklines and period deltas, auto-generated insights, and delivery outcomes (failure breakdown + time-window compliance). Use this for broad analytics questions like "how are we doing?" or "give me a full status report".',
  inputSchema: {
    type: 'object',
    properties: {
      range: { type: 'string', enum: ['7d', '30d', '90d'], description: 'Time range (default 7d)' },
    },
    required: [],
    additionalProperties: false,
  },
  zodSchema: rangeInputSchema,
  riskLevel: 'read',
  requiredRole: 'dispatcher',
  doing: ({ range }) => `Looking at the ${DAYS[range ?? '7d']}`,
  did: (_, { range }) => `Looked at the ${DAYS[range ?? '7d']}`,
  async execute(input, ctx: ToolContext) {
    const range = input.range ?? '7d';
    const { getEnhancedOverview, generateInsights, getDeliveryOutcomes } = await import(
      '../../../modules/analytics/service.js'
    );
    const [overview, insights, outcomes] = await Promise.all([
      getEnhancedOverview(ctx.tenantId, range),
      generateInsights(ctx.tenantId, range),
      getDeliveryOutcomes(ctx.tenantId, range),
    ]);
    return inUnits({ overview, insights, outcomes }, ctx);
  },
};

// ---------- compare_periods ----------

export const comparePeriodsT: NLOpsTool<RangeInput> = {
  name: 'compare_periods',
  description: 'Compare analytics between current and previous period. Returns both period stats and percentage changes. Use for "compare this week to last week" or "how are we trending?" questions.',
  inputSchema: {
    type: 'object',
    properties: {
      range: { type: 'string', enum: ['7d', '30d', '90d'], description: 'Time range — compares this period vs the same length before it (default 7d)' },
    },
    required: [],
    additionalProperties: false,
  },
  zodSchema: rangeInputSchema,
  riskLevel: 'read',
  requiredRole: 'dispatcher',
  doing: () => 'Comparing with the time before',
  did: () => 'Compared with the time before',
  async execute(input, ctx: ToolContext) {
    const { comparePeriods } = await import('../../../modules/analytics/service.js');
    return inUnits(await comparePeriods(ctx.tenantId, input.range ?? '7d'), ctx);
  },
};

// ---------- get_delivery_outcomes ----------

export const getDeliveryOutcomesT: NLOpsTool<RangeInput> = {
  name: 'get_delivery_outcomes',
  description: 'Get delivery failure breakdown by category (not home, wrong address, etc.), daily status distribution, and time-window compliance rate. Use for "why are deliveries failing?" or "what are our failure reasons?" questions.',
  inputSchema: {
    type: 'object',
    properties: {
      range: { type: 'string', enum: ['7d', '30d', '90d'], description: 'Time range (default 7d)' },
    },
    required: [],
    additionalProperties: false,
  },
  zodSchema: rangeInputSchema,
  riskLevel: 'read',
  requiredRole: 'dispatcher',
  doing: ({ range }) => `Looking at the ${DAYS[range ?? '7d']}`,
  did: (_, { range }) => `Looked at the ${DAYS[range ?? '7d']}`,
  async execute(input, ctx: ToolContext) {
    const { getDeliveryOutcomes } = await import('../../../modules/analytics/service.js');
    return getDeliveryOutcomes(ctx.tenantId, input.range ?? '7d');
  },
};

// `any`: each tool has an input and a result of its own, and the registry parses the input before it gets there.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const queryTools: NLOpsTool<any, any>[] = [
  getOperationalSummary,
  searchOrders,
  getOrderDetails,
  getRouteDetails,
  listRoutes,
  findDriver,
  getDriverPerformance,
  getAnalytics,
  getAddressIntelligenceTool,
  getIntelligenceInsightsTool,
  getRouteRiskTool,
  getAnalyticsDeep,
  comparePeriodsT,
  getDeliveryOutcomesT,
];

import { z } from 'zod';

export const dashboardStatsSchema = z.object({
  ordersToday: z.number(),
  activeRoutes: z.number(),
  activeDrivers: z.number(),
  deliveryRate: z.number(),
  totalVehicles: z.number(),
  recentOrders: z.array(z.object({
    id: z.string(),
    recipientName: z.string(),
    status: z.string(),
    priority: z.string(),
    packageCount: z.number(),
    createdAt: z.string(),
  })),
});
export type DashboardStats = z.infer<typeof dashboardStatsSchema>;

// ---- Today: the first screen ----

const placeSchema = z.tuple([z.number(), z.number()]);

export const todayStopSchema = z.object({
  id: z.string(),
  /** Its number in the round. */
  n: z.number(),
  name: z.string(),
  street: z.string(),
  phone: z.string().nullable(),
  note: z.string().nullable(),
  /** [lng, lat] */
  at: placeSchema.nullable(),
  state: z.enum(['open', 'next', 'done', 'failed']),
  promisedFrom: z.string().nullable(),
  promisedUntil: z.string().nullable(),
  /** When the van gets there, for stops still to come. */
  arrives: z.string().nullable(),
  doneAt: z.string().nullable(),
  /** Minutes after the promised time, for a stop still to come. 0 when in time. */
  late: z.number(),
});
export type TodayStop = z.infer<typeof todayStopSchema>;

export const todayVanSchema = z.object({
  /** The driver's id: a van is where its driver is. */
  id: z.string(),
  name: z.string(),
  /** Which of the van colors. */
  color: z.number(),
  vehicle: z.string().nullable(),
  phone: z.string().nullable(),
  /** `out`: drives a round. `sent`: has one and has not left. `in`: free. `off`: not working. */
  state: z.enum(['out', 'sent', 'in', 'off']),
  at: placeSchema.nullable(),
  round: z.object({
    id: z.string(),
    name: z.string(),
    /** Encoded polyline of the streets, when known. */
    line: z.string().nullable(),
    stops: z.array(todayStopSchema),
  }).nullable(),
});
export type TodayVan = z.infer<typeof todayVanSchema>;

/** What a person has to do, the most pressing first. */
export const todayNeedSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('late'), vanId: z.string(), stop: todayStopSchema }),
  z.object({ kind: z.literal('not_delivered'), vanId: z.string().nullable(), reason: z.string(), stop: todayStopSchema }),
  z.object({ kind: z.literal('not_left'), vanId: z.string(), minutes: z.number() }),
  z.object({ kind: z.literal('no_driver'), roundId: z.string(), name: z.string(), stops: z.number() }),
  z.object({ kind: z.literal('to_plan'), count: z.number(), firstUntil: z.string().nullable() }),
  z.object({ kind: z.literal('to_send'), rounds: z.number(), stops: z.number() }),
]);
export type TodayNeed = z.infer<typeof todayNeedSchema>;

export const todaySchema = z.object({
  shop: z.object({ name: z.string(), at: placeSchema.nullable(), timezone: z.string() }),
  vans: z.array(todayVanSchema),
  needs: z.array(todayNeedSchema),
  delivered: z.number(),
  notDelivered: z.number(),
  latest: z.array(z.object({ id: z.string(), name: z.string(), street: z.string(), at: z.string(), ok: z.boolean(), vanId: z.string().nullable() })),
});
export type Today = z.infer<typeof todaySchema>;

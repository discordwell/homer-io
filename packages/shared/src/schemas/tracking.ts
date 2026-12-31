import { z } from 'zod';

export const locationUpdateSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  // Phones report null while standing still, and headings such as 271.4.
  speed: z.number().min(0).nullish(),
  heading: z.number().min(0).max(360).transform(Math.round).nullish(),
  accuracy: z.number().min(0).nullish(),
});
export type LocationUpdate = z.infer<typeof locationUpdateSchema>;

export const deliveryEventSchema = z.object({
  routeId: z.string().uuid(),
  orderId: z.string().uuid(),
  status: z.enum(['delivered', 'failed']),
  failureReason: z.string().max(500).optional(),
  signature: z.string().optional(),
  photoUrl: z.string().optional(),
});
export type DeliveryEvent = z.infer<typeof deliveryEventSchema>;

/** How a stop ended. `completedAt` is when the driver tapped; without a net that is long before it arrives here. */
export const stopResultSchema = deliveryEventSchema.pick({ status: true, failureReason: true }).extend({
  completedAt: z.string().datetime().optional(),
});
export type StopResult = z.infer<typeof stopResultSchema>;

export const routeStartSchema = z.object({ startedAt: z.string().datetime().optional() });

export const routeStatusTransitionSchema = z.object({
  status: z.enum(['planned', 'in_progress', 'completed', 'cancelled']),
});
export type RouteStatusTransition = z.infer<typeof routeStatusTransitionSchema>;

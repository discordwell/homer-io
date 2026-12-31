import { z } from 'zod';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31');
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 08:30');

export const dayQuerySchema = z.object({ date: day.optional() });

export const planDaySchema = z.object({
  date: day.optional(),
  /** At most this many stops for one van. */
  maxStops: z.number().int().min(1).max(200).optional(),
  /** Stops may change vans. Without it, only orders that have no van are given one. */
  rearrange: z.boolean().optional(),
});
export type PlanDayInput = z.infer<typeof planDaySchema>;

export const savePlanSchema = z.object({
  date: day,
  version: z.string(),
  /** Order ids in visiting order, by driver id. Orders in no route go back to the tray. */
  routes: z.record(z.string().uuid(), z.array(z.string().uuid()).max(400)),
  pinned: z.array(z.string().uuid()).max(1000).default([]),
});
export type SavePlanInput = z.infer<typeof savePlanSchema>;

export const sendOutSchema = z.object({ date: day.optional() });
export type SendOutInput = z.infer<typeof sendOutSchema>;

export const daySetupSchema = z.object({
  depot: z.object({
    label: z.string().trim().min(1).max(120),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }).optional(),
  workday: z.object({ from: clock, to: clock }).optional(),
});
export type DaySetupInput = z.infer<typeof daySetupSchema>;

/** How a van works on one day: like the others, not at all, or in hours of its own. */
export const vanDaySchema = z.object({
  works: z.union([z.enum(['usual', 'off']), z.object({ from: clock, to: clock })]),
});
export type VanDay = z.infer<typeof vanDaySchema>['works'];

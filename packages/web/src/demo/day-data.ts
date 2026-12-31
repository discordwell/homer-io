import type { PlanProblem } from '@homer-io/shared/planning';
import type { Story } from './day.js';

export type ShopKind = 'flowers' | 'furniture' | 'pharmacy';

export interface DayOrder {
  id: string;
  name: string;
  area: string;
  street: string;
  at: [number, number];
  item: string;
  /** Minutes after midnight. */
  window?: [number, number];
  /** Minutes at the door. */
  service?: number;
  size?: number;
  note?: string;
  needs?: string[];
  sign?: boolean;
  gift?: { from: string; text: string };
}

export interface DayVan {
  id: string;
  name: string;
  vehicle: string;
  carries: number;
  has?: string[];
}

/** One shop's morning. Place 0 is the shop, place i the order i - 1. */
export interface DayData {
  kind: ShopKind;
  name: string;
  at: [number, number];
  street: string;
  phone: string;
  vans: DayVan[];
  orders: DayOrder[];
  seconds: number[][];
  meters: number[][];
  /** Encoded street geometry from place to place. */
  paths: string[][];
  /** What goes wrong today; picked by scripts/demo/pick-story.mts. */
  story: Story;
}

const FILES: Record<ShopKind, () => Promise<{ default: unknown }>> = {
  flowers: () => import('./days/flowers.json'),
  furniture: () => import('./days/furniture.json'),
  pharmacy: () => import('./days/pharmacy.json'),
};

export async function loadDay(kind: ShopKind): Promise<DayData> {
  return (await FILES[kind]()).default as DayData;
}

export const MINUTE = 60;
export const OPENS = 8 * 3600 + 15 * MINUTE;
export const CLOSES = 14 * 3600;

export function problemOf(day: DayData): PlanProblem {
  return {
    travel: { seconds: day.seconds, meters: day.meters },
    jobs: day.orders.map((o, i) => ({
      id: o.id, place: i + 1, service: (o.service ?? 6) * MINUTE,
      window: o.window && [o.window[0] * MINUTE, o.window[1] * MINUTE],
      load: { count: o.size ?? 1 }, needs: o.needs,
    })),
    vans: day.vans.map((v) => ({ id: v.id, start: 0, end: 0, shift: [OPENS, CLOSES], capacity: { count: v.carries }, has: v.has })),
  };
}

import type { Plan, PlanProblem } from './types.js';

/** What the plan board shows about a stop. The numbers are in the problem. */
export interface StopCard {
  name: string;
  street: string;
  at: [lng: number, lat: number];
  parcels?: number;
  phone?: string;
  note?: string;
  urgent?: boolean;
  /** The day it was promised for, when that day is over: "2026-12-30". */
  overdue?: string;
}

export interface VanCard {
  name: string;
  /** Which of the van colors: the driver's own, the same on every screen. */
  color: number;
  vehicle?: string;
  /** Still out on an earlier route; the shift in the problem starts when it is back. */
  out?: boolean;
  /** Other hours than everybody's, for this day only. */
  hours?: [from: number, to: number];
}

/** The part of the day that planning changes. */
export interface DayPlan {
  /** Changes with every change of the plan; saving over another version is refused. */
  version: string;
  plan: Plan;
  /** Stops placed by hand, which re-planning leaves on their van. */
  pinned: string[];
  /** Vans whose driver already sees the route. */
  sent: string[];
  /** Streets of each route, as an encoded polyline. */
  geometry: Record<string, string>;
}

/**
 * One day of a workspace, ready to be planned. Vans have the id of their
 * driver. The clock of the problem is the clock on the wall in seconds since
 * midnight, so 8:30 is 30600; `origin` is the instant of its zero.
 */
export interface DayBoard extends DayPlan {
  date: string;
  origin: string;
  units: 'imperial' | 'metric';
  problem: PlanProblem;
  stops: Record<string, StopCard>;
  vans: Record<string, VanCard>;
  /** Drivers who do not work that day. */
  off: { id: string; name: string }[];
  /** Orders without a position on the map; nobody can plan them. */
  lost: { id: string; name: string }[];
  /** Open orders beyond the number one board can hold. */
  more: number;
  start: { label: string; at: [lng: number, lat: number]; guessed: boolean };
  workday: [from: number, to: number];
  /** False when no street router answered and times are estimates. */
  streets: boolean;
}

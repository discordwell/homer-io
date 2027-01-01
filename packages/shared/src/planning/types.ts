/**
 * A day's delivery plan. All times are seconds on one clock (any origin, the
 * same for the whole problem); all distances are meters. `place` is an index
 * into the travel matrix.
 */
export interface Load {
  weight?: number;
  volume?: number;
  count?: number;
}

export interface PlanJob {
  id: string;
  place: number;
  /** Seconds at the door. */
  service: number;
  /** The customer was promised a start between these two. */
  window?: [open: number, close: number];
  load?: Load;
  /** Higher is kept first when not everything fits. Normal is 1. */
  priority?: number;
  /** Only a van that has all of these can take it, such as "fridge" or "two people". */
  needs?: string[];
  /** The dispatcher put it on this van; the solver leaves it there. */
  pinnedTo?: string;
}

export interface PlanVan {
  id: string;
  start: number;
  /** Where the day ends; none = after the last stop. */
  end?: number;
  shift: [from: number, to: number];
  /** A missing or zero entry means no limit. */
  capacity?: Load;
  maxStops?: number;
  has?: string[];
}

export interface Travel {
  seconds: number[][];
  meters: number[][];
}

export interface PlanProblem {
  jobs: PlanJob[];
  vans: PlanVan[];
  travel: Travel;
}

export interface Plan {
  /** Job ids in visiting order, for every van of the problem. */
  routes: Record<string, string[]>;
  /** Jobs no van can take today. */
  left: string[];
}

export interface StopTiming {
  jobId: string;
  arrive: number;
  /** Service starts: arrival, or the window opening if later. */
  start: number;
  leave: number;
  /** Seconds after the promised window. */
  late: number;
  driveSeconds: number;
  driveMeters: number;
}

export interface VanTiming {
  vanId: string;
  stops: StopTiming[];
  depart: number;
  back: number;
  driveSeconds: number;
  driveMeters: number;
  lateStops: number;
  lateSeconds: number;
  /** Seconds past the end of the shift. */
  overtime: number;
  /** What the length of the working day weighs, in seconds of driving. */
  work: number;
  /** Load limits the route breaks, such as "weight". */
  over: string[];
}

/** What a change to the plan costs. Negative is a saving. */
export interface PlanChange {
  driveSeconds: number;
  driveMeters: number;
  lateStops: number;
  lateSeconds: number;
  overtime: number;
  work: number;
  /** How much the working day grows for the van whose day grows most, driving included. */
  dayLonger: number;
  over: string[];
}

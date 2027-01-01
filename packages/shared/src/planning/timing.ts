import type { Load, Plan, PlanChange, PlanJob, PlanProblem, PlanVan, VanTiming } from './types.js';

const LOADS = ['weight', 'volume', 'count'] as const;

const byId = new WeakMap<PlanJob[], Map<string, PlanJob>>();

function jobsById(problem: PlanProblem): Map<string, PlanJob> {
  let map = byId.get(problem.jobs);
  if (!map) byId.set(problem.jobs, (map = new Map(problem.jobs.map((j) => [j.id, j]))));
  return map;
}

export function findVan(problem: PlanProblem, vanId: string): PlanVan {
  const van = problem.vans.find((v) => v.id === vanId);
  if (!van) throw new Error(`No van ${vanId}`);
  return van;
}
/** One second late weighs as much as this many seconds of driving. */
export const LATE_WEIGHT = 20;
/** What a second of work weighs beside a second of driving, when the plan is meant to share the work fairly. */
export const FAIRNESS = 0.15;
/** A promised stop is put off to spare the van a wait, but never closer than this to the end of the promise. */
export const SPARE = 1800;

/** What a working day weighs, waiting included. The second half of a full day weighs more than the first, so that work is shared. */
export function dayWeight(van: PlanVan, seconds: number, fairness = FAIRNESS): number {
  return fairness * seconds * (1 + seconds / (2 * Math.max(1, van.shift[1] - van.shift[0])));
}

/** How much later than the shift the van can leave and still be back at the same time: it waits less on the way. */
function canWait({ travel }: PlanProblem, van: PlanVan, stops: PlanJob[]): number {
  let place = van.start;
  let clock = van.shift[0];
  let waited = 0;
  let room = Infinity;
  for (const job of stops) {
    const arrive = clock + travel.seconds[place][job.place];
    const start = Math.max(arrive, job.window?.[0] ?? arrive);
    waited += start - arrive;
    room = Math.min(room, waited + Math.max(0, (job.window?.[1] ?? Infinity) - SPARE - start));
    clock = start + job.service;
    place = job.place;
  }
  return Math.min(waited, room);
}

/** Walks one route and says when the van is where. It leaves late enough not to wait on the way for nothing. */
export function timeRoute(problem: PlanProblem, vanId: string, jobIds: string[], jobs = jobsById(problem)): VanTiming {
  const van = findVan(problem, vanId);
  const { seconds, meters } = problem.travel;
  const total: Required<Load> = { weight: 0, volume: 0, count: 0 };
  const stops = jobIds.map((id) => {
    const job = jobs.get(id);
    if (!job) throw new Error(`No job ${id}`);
    return job;
  });
  const depart = van.shift[0] + canWait(problem, van, stops);
  const t: VanTiming = {
    vanId, stops: [], depart, back: depart,
    driveSeconds: 0, driveMeters: 0, lateStops: 0, lateSeconds: 0, overtime: 0, work: 0, over: [],
  };
  let place = van.start;
  let clock = depart;

  for (const job of stops) {
    const driveSeconds = seconds[place][job.place];
    const driveMeters = meters[place][job.place];
    const arrive = clock + driveSeconds;
    const start = Math.max(arrive, job.window?.[0] ?? arrive);
    const late = Math.max(0, start - (job.window?.[1] ?? start));
    clock = start + job.service;
    place = job.place;
    t.stops.push({ jobId: job.id, arrive, start, leave: clock, late, driveSeconds, driveMeters });
    t.driveSeconds += driveSeconds;
    t.driveMeters += driveMeters;
    if (late > 0) { t.lateStops += 1; t.lateSeconds += late; }
    for (const k of LOADS) total[k] += job.load?.[k] ?? 0;
  }

  if (jobIds.length > 0 && van.end !== undefined) {
    t.driveSeconds += seconds[place][van.end];
    t.driveMeters += meters[place][van.end];
    clock += seconds[place][van.end];
  }
  t.back = clock;
  t.overtime = Math.max(0, clock - van.shift[1]);
  t.work = dayWeight(van, t.back - t.depart);
  t.over = LOADS.filter((k) => (van.capacity?.[k] ?? 0) > 0 && total[k] > (van.capacity?.[k] ?? 0));
  if (van.maxStops && jobIds.length > van.maxStops) t.over.push('stops');
  return t;
}

export function timePlan(problem: PlanProblem, plan: Plan): VanTiming[] {
  const jobs = jobsById(problem);
  return problem.vans.map((v) => timeRoute(problem, v.id, plan.routes[v.id] ?? [], jobs));
}

export function canCarry(van: PlanVan, job: PlanJob): boolean {
  return (job.needs ?? []).every((n) => van.has?.includes(n));
}

export function vanOf(plan: Plan, jobId: string): string | null {
  return Object.keys(plan.routes).find((v) => plan.routes[v].includes(jobId)) ?? null;
}

/** The plan with one job moved. `index` counts in the target route without the job. */
export function moveJob(plan: Plan, jobId: string, toVan: string | null, index = 0): Plan {
  const routes = Object.fromEntries(Object.entries(plan.routes).map(([v, ids]) => [v, ids.filter((id) => id !== jobId)]));
  const left = plan.left.filter((id) => id !== jobId);
  if (toVan === null) return { routes, left: [...left, jobId] };
  const target = routes[toVan] ?? [];
  routes[toVan] = [...target.slice(0, index), jobId, ...target.slice(index)];
  return { routes, left };
}

const sum = (list: VanTiming[], pick: (t: VanTiming) => number) => list.reduce((s, t) => s + pick(t), 0);

/** What `after` costs over `before`, looking only at vans whose route changed. */
export function comparePlans(problem: PlanProblem, before: Plan, after: Plan): PlanChange {
  const jobs = jobsById(problem);
  const changed = problem.vans.filter((v) => (before.routes[v.id] ?? []).join() !== (after.routes[v.id] ?? []).join());
  const a = changed.map((v) => timeRoute(problem, v.id, before.routes[v.id] ?? [], jobs));
  const b = changed.map((v) => timeRoute(problem, v.id, after.routes[v.id] ?? [], jobs));
  const diff = (pick: (t: VanTiming) => number) => sum(b, pick) - sum(a, pick);
  return {
    driveSeconds: diff((t) => t.driveSeconds),
    driveMeters: diff((t) => t.driveMeters),
    lateStops: diff((t) => t.lateStops),
    lateSeconds: diff((t) => t.lateSeconds),
    overtime: diff((t) => t.overtime),
    work: diff((t) => t.work),
    dayLonger: Math.max(0, ...b.map((t, i) => t.back - t.depart - (a[i].back - a[i].depart))),
    over: [...new Set(b.flatMap((t) => t.over))],
  };
}

/** What a change weighs in all, to compare one with another: driving, the drivers' time, and lateness many times over. */
export function weigh(change: Pick<PlanChange, 'driveSeconds' | 'lateSeconds' | 'overtime' | 'work'>): number {
  return change.driveSeconds + LATE_WEIGHT * (change.lateSeconds + change.overtime) + change.work;
}

/** The cheapest position for a job on a van, and what moving it there costs. */
export function bestMove(problem: PlanProblem, plan: Plan, jobId: string, toVan: string): { index: number; plan: Plan; change: PlanChange } {
  // Only the target differs from one position to the next, so only the target is timed again.
  const target = (plan.routes[toVan] ?? []).filter((id) => id !== jobId);
  let index = 0;
  let least = Infinity;
  for (let i = 0; i <= target.length; i++) {
    const cost = weigh(timeRoute(problem, toVan, [...target.slice(0, i), jobId, ...target.slice(i)]));
    if (cost < least) { least = cost; index = i; }
  }
  const next = moveJob(plan, jobId, toVan, index);
  return { index, plan: next, change: comparePlans(problem, plan, next) };
}

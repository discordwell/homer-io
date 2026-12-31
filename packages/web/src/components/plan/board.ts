import { bestMove, comparePlans, moveJob, timeRoute, weigh, type DayBoard, type Plan, type PlanChange, type PlanProblem, type VanTiming } from '@homer-io/shared/planning';

const timed = new WeakMap<PlanProblem, Map<string, VanTiming>>();

/** The timing of a route. The same route gives the same object, so a lane that did not change is not drawn again. */
export function timesOf(problem: PlanProblem, plan: Plan): VanTiming[] {
  let known = timed.get(problem);
  if (!known) timed.set(problem, (known = new Map()));
  return problem.vans.map((v) => {
    const ids = plan.routes[v.id] ?? [];
    const key = `${v.id}:${ids.join()}`;
    let t = known.get(key);
    if (!t) known.set(key, (t = timeRoute(problem, v.id, ids)));
    return t;
  });
}

export interface Quote {
  plan: Plan;
  change: PlanChange;
  best: boolean;
}

const quoted = new WeakMap<DayBoard, Map<string, Map<string, Quote>>>();

/** What a stop would cost on every van, each at its best place there. */
export function quotesFor(day: DayBoard, jobId: string): Map<string, Quote> {
  let known = quoted.get(day);
  if (!known) quoted.set(day, (known = new Map()));
  let quotes = known.get(jobId);
  if (!quotes) known.set(jobId, (quotes = quoteAll(day, jobId)));
  return quotes;
}

function quoteAll(day: DayBoard, jobId: string): Map<string, Quote> {
  const own = Object.keys(day.plan.routes).find((v) => day.plan.routes[v].includes(jobId));
  const quotes = new Map<string, Quote>();
  let best: Quote | null = null;
  for (const v of day.problem.vans) {
    if (v.id === own) continue;
    const { plan, change } = bestMove(day.problem, day.plan, jobId, v.id);
    const quote = { plan, change, best: false };
    quotes.set(v.id, quote);
    if (!change.over.length && (!best || weigh(change) < weigh(best.change))) best = quote;
  }
  if (best && quotes.size > 1) best.best = true;
  return quotes;
}

/** A stop moved to another place in its own route. */
export function reorder(day: DayBoard, jobId: string, vanId: string, index: number): Quote {
  const plan = moveJob(day.plan, jobId, vanId, index);
  return { plan, change: comparePlans(day.problem, day.plan, plan), best: false };
}

/** The day with a plan changed by hand. The streets of changed routes are not known until it is saved. */
export function withPlan(day: DayBoard, plan: Plan, pinned: string[]): DayBoard {
  const same = (v: string) => (day.plan.routes[v] ?? []).join() === (plan.routes[v] ?? []).join();
  return { ...day, plan, pinned, geometry: Object.fromEntries(Object.entries(day.geometry).filter(([v]) => same(v))) };
}

/** An earlier plan for the orders of today's board: some may be gone, others new. */
export function onlyKnown(day: DayBoard, plan: Plan): Plan {
  const open = new Set(day.problem.jobs.map((j) => j.id));
  const routes = Object.fromEntries(day.problem.vans.map((v) => [v.id, (plan.routes[v.id] ?? []).filter((id) => open.has(id))]));
  Object.values(routes).flat().forEach((id) => open.delete(id));
  return { routes, left: [...open] };
}

/** The hours the lanes show: those that are used, and the whole working day while nothing is planned. */
export function hoursShown(day: DayBoard, times: VanTiming[]): [from: number, to: number] {
  const used = times.filter((t) => t.stops.length);
  const shifts = day.problem.vans.map((v) => v.shift);
  const from = used.length ? Math.min(...used.map((t) => t.depart)) : Math.min(day.workday[1] - 3600, ...shifts.map((s) => s[0]));
  const to = used.length ? Math.max(...used.map((t) => t.back)) : day.workday[1];
  return [Math.floor(from / 1800) * 1800, Math.ceil((to + 300) / 1800) * 1800];
}

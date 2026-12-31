import { bestMove, canCarry, comparePlans, moveJob, timeRoute, weigh, type DayBoard, type Plan, type PlanChange, type PlanProblem, type VanTiming } from '@homer-io/shared/planning';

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
  /** What the van would need and does not have, such as "fridge". It cannot take the stop. */
  lacks: string[];
}

/** What a host of the board has to know about a day. The server knows all of it. */
export type BoardDay = Pick<DayBoard, 'date' | 'problem' | 'plan' | 'stops' | 'vans' | 'start' | 'workday'>
  & Partial<Pick<DayBoard, 'units' | 'pinned' | 'sent' | 'off' | 'lost' | 'more' | 'streets'>>
  & { /** Streets by van, encoded or as points. Without them routes are dashes. */ geometry?: Record<string, string | [number, number][]> };

/** The same day with nothing left open. */
export type FullDay = Required<BoardDay>;

export function fullDay(day: BoardDay): FullDay {
  return { units: 'metric', pinned: [], sent: [], off: [], lost: [], more: 0, streets: true, geometry: {}, ...day };
}

const quoted = new WeakMap<FullDay, Map<string, Map<string, Quote>>>();

/** What a stop would cost on every van, each at its best place there. */
export function quotesFor(day: FullDay, jobId: string): Map<string, Quote> {
  let known = quoted.get(day);
  if (!known) quoted.set(day, (known = new Map()));
  let quotes = known.get(jobId);
  if (!quotes) known.set(jobId, (quotes = quoteAll(day, jobId)));
  return quotes;
}

function quoteAll(day: FullDay, jobId: string): Map<string, Quote> {
  const job = day.problem.jobs.find((j) => j.id === jobId);
  const own = Object.keys(day.plan.routes).find((v) => day.plan.routes[v].includes(jobId));
  const quotes = new Map<string, Quote>();
  let best: Quote | null = null;
  for (const v of day.problem.vans) {
    if (v.id === own) continue;
    const { plan, change } = bestMove(day.problem, day.plan, jobId, v.id);
    const lacks = (job?.needs ?? []).filter((n) => !v.has?.includes(n));
    const quote = { plan, change, best: false, lacks };
    quotes.set(v.id, quote);
    if (job && canCarry(v, job) && !change.over.length && (!best || weigh(change) < weigh(best.change))) best = quote;
  }
  // The least bad of several bad ones is not called the best.
  if (best && quotes.size > 1 && best.change.lateSeconds < 60 && best.change.overtime < 60) best.best = true;
  return quotes;
}

/** A stop moved to another place in its own route. */
export function reorder(day: FullDay, jobId: string, vanId: string, index: number): Quote {
  const plan = moveJob(day.plan, jobId, vanId, index);
  return { plan, change: comparePlans(day.problem, day.plan, plan), best: false, lacks: [] };
}

/** The day with a plan changed by hand. The streets of changed routes are not known until it is saved. */
export function withPlan<D extends BoardDay>(day: D, plan: Plan, pinned: string[]): D {
  const same = (v: string) => (day.plan.routes[v] ?? []).join() === (plan.routes[v] ?? []).join();
  return { ...day, plan, pinned, geometry: Object.fromEntries(Object.entries(day.geometry ?? {}).filter(([v]) => same(v))) };
}

/** The drivers who have a route already and see what `next` makes of it, by first name. */
export function seenBy(day: Pick<DayBoard, 'plan' | 'sent' | 'vans'>, next: Plan): string[] {
  return day.sent.filter((v) => (day.plan.routes[v] ?? []).join() !== (next.routes[v] ?? []).join()).map((v) => day.vans[v].name.split(' ')[0]);
}

const plain = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** The stops whose name and street have every word of the search, names that begin with it first. */
export function findStops(day: FullDay, search: string): string[] {
  const words = plain(search).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const rank = (id: string) => { const at = plain(day.stops[id].name).indexOf(words[0]); return at < 0 ? 2 : at > 0 ? 1 : 0; };
  return Object.keys(day.stops)
    .filter((id) => { const text = plain(`${day.stops[id].name} ${day.stops[id].street}`); return words.every((w) => text.includes(w)); })
    .sort((a, b) => rank(a) - rank(b) || day.stops[a].name.localeCompare(day.stops[b].name));
}

/** An earlier plan for the orders of today's board: some may be gone, others new. */
export function onlyKnown(day: FullDay, plan: Plan): Plan {
  const open = new Set(day.problem.jobs.map((j) => j.id));
  const routes = Object.fromEntries(day.problem.vans.map((v) => [v.id, (plan.routes[v.id] ?? []).filter((id) => open.has(id))]));
  Object.values(routes).flat().forEach((id) => open.delete(id));
  return { routes, left: [...open] };
}

/** The hours the lanes show: those that are used, and the whole working day while nothing is planned. */
export function hoursShown(day: FullDay, times: VanTiming[]): [from: number, to: number] {
  const used = times.filter((t) => t.stops.length);
  const shifts = day.problem.vans.map((v) => v.shift);
  const from = used.length ? Math.min(...used.map((t) => t.depart)) : Math.min(day.workday[1] - 3600, ...shifts.map((s) => s[0]));
  const to = used.length ? Math.max(...used.map((t) => t.back)) : day.workday[1];
  return [Math.floor(from / 1800) * 1800, Math.ceil((to + 300) / 1800) * 1800];
}

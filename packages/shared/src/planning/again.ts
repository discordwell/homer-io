import type { DayPlan } from './board.js';
import type { Load, Plan, PlanProblem } from './types.js';

/** Far above what lateness can cost: a stop that has its van is never left behind for being late. */
const STAYS = 1000;

/**
 * Planning a day that has a plan already. Usually only the orders without a van
 * are given one, and every other stop stays on its van. With `rearrange` the
 * stops may change vans, except those placed by hand; routes the drivers
 * already see are not touched at all.
 *
 * Solve `problem`, then `finish` makes the plan of the whole day from the answer.
 */
export function planAgain({ problem, plan, pinned, sent }: Pick<DayPlan, 'plan' | 'pinned' | 'sent'> & { problem: PlanProblem }, rearrange: boolean): { problem: PlanProblem; finish: (found: Plan) => Plan } {
  const closed = new Set(rearrange ? sent : []);
  const byHand = new Set(pinned);
  const vanOf = new Map(Object.entries(plan.routes).flatMap(([van, ids]) => ids.map((id) => [id, van] as const)));
  const stays = (id: string) => vanOf.has(id) && (!rearrange || byHand.has(id));
  const loads = new Map(problem.jobs.map((j) => [j.id, j.load]));

  return {
    problem: {
      ...problem,
      jobs: problem.jobs.filter((j) => !closed.has(vanOf.get(j.id) ?? '')).map((j) => (stays(j.id) ? { ...j, pinnedTo: vanOf.get(j.id), priority: STAYS } : j)),
      vans: problem.vans.filter((v) => !closed.has(v.id)).map((v) => {
        // What stays also stays where it is too much; only nothing more is added.
        const kept = (plan.routes[v.id] ?? []).filter(stays);
        const room = (k: keyof Load) => v.capacity?.[k] && Math.max(v.capacity[k], kept.reduce((n, id) => n + (loads.get(id)?.[k] ?? 0), 1e-6));
        return { ...v, capacity: { weight: room('weight'), volume: room('volume'), count: room('count') }, maxStops: v.maxStops && Math.max(v.maxStops, kept.length) };
      }),
    },
    finish: (found) => ({
      left: found.left,
      routes: Object.fromEntries(problem.vans.map((v) => {
        const before = plan.routes[v.id] ?? [];
        const after = found.routes[v.id] ?? [];
        const same = before.length === after.length && before.every((id) => after.includes(id));
        return [v.id, closed.has(v.id) || (same && !rearrange) ? before : after];
      })),
    }),
  };
}

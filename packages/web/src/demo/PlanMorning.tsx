import { useMemo, useState } from 'react';
import { solvePlan, type Plan } from '@homer-io/shared/planning';
import { withPlan, type BoardDay } from '../components/plan/board.js';
import { PlanBoard } from '../components/plan/PlanBoard.js';
import { MINUTE, OPENS, problemOf, type DayData } from './day-data.js';
import { pathOf } from './geometry.js';

/** The streets of every van, there and back. */
function streetsOf(data: DayData, plan: Plan): Record<string, [number, number][]> {
  const place = new Map(data.orders.map((o, i) => [o.id, i + 1]));
  return Object.fromEntries(Object.entries(plan.routes).map(([van, ids]) => {
    const stops = [0, ...ids.map((id) => place.get(id)!), 0];
    return [van, ids.length ? stops.slice(1).flatMap((to, i) => pathOf(data.paths[stops[i]][to]).points) : []];
  }));
}

/** The office before the vans leave: the plan of the demo morning, open for changes. */
export default function PlanMorning({ data, plan, onSend, onClose }: { data: DayData; plan: Plan; onSend: (plan: Plan) => void; onClose: () => void }) {
  const [day, setDay] = useState<BoardDay>(() => ({
    date: new Date().toISOString().slice(0, 10), units: 'imperial', plan, problem: problemOf(data),
    stops: Object.fromEntries(data.orders.map((o) => [o.id, { name: o.name, street: `${o.street}, ${o.area}`, at: o.at, parcels: o.size ?? 1, note: o.note }])),
    vans: Object.fromEntries(data.vans.map((v, i) => [v.id, { name: v.name, color: i, vehicle: v.vehicle }])),
    start: { label: data.name, at: data.at, guessed: false }, workday: [OPENS, OPENS + 4 * 60 * MINUTE],
  }));
  const shown = useMemo(() => ({ ...day, geometry: streetsOf(data, day.plan) }), [data, day]);
  const change = (next: Plan, pinned: string[]) => setDay((d) => withPlan(d, next, pinned));

  return (
    <div className="demo-plan" role="dialog" aria-label="Plan">
      <PlanBoard day={shown} title={`${data.name}, 8:03`} onChange={change}
        onPlan={() => {
          const pinned = day.pinned ?? [];
          const at = (id: string) => Object.keys(day.plan.routes).find((v) => day.plan.routes[v].includes(id));
          const problem = { ...day.problem, jobs: day.problem.jobs.map((j) => (pinned.includes(j.id) ? { ...j, pinnedTo: at(j.id) } : j)) };
          change(solvePlan(problem, { rounds: 1500, fairness: 0.6, from: day.plan }), pinned);
        }}
        onSend={day.plan.left.length ? undefined : () => onSend(day.plan)}
        extra={<button type="button" className="pb-setup" onClick={onClose}>Back to the map</button>} />
    </div>
  );
}

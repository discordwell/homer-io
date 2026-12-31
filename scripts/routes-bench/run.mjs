// How good and how fast is Homer's planner? node run.mjs DAY.json [ms ...]
import { readFileSync } from 'node:fs';
import { solvePlan, timePlan } from '../../packages/shared/dist/planning/index.js';
const { problem } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const sum = (l, f) => l.reduce((s, x) => s + f(x), 0);
for (const ms of (process.argv.slice(3).map(Number).concat(process.argv[3] ? [] : [1000]))) {
  const begin = performance.now();
  const plan = solvePlan(problem, { ms, fairness: Number(process.env.FAIR ?? 0) });
  const took = performance.now() - begin;
  const t = timePlan(problem, plan);
  console.log(JSON.stringify({ stops: problem.jobs.length, ms, took: Math.round(took), drive: sum(t, (x) => x.driveSeconds), late: sum(t, (x) => x.lateStops), overtime: Math.round(sum(t, (x) => x.overtime)), over: t.flatMap((x) => x.over).length, left: plan.left.length, vans: t.filter((x) => x.stops.length).length, hours: t.map((x) => ((x.back - x.depart) / 3600).toFixed(1)).join(' ') }));
}

import { Worker } from 'node:worker_threads';
import type { Plan, PlanProblem, SolveOptions } from '@homer-io/shared/planning';

/** The search is given to the thread as text with the planner's address, so it starts the same from source and from the build. */
const THREAD = `
const { parentPort, workerData } = require('node:worker_threads');
import(workerData.planner).then(({ solvePlan }) => parentPort.postMessage(solvePlan(workerData.problem, workerData.options)));
`;

/** Longer searches are better, but with less and less to gain: 100 stops are within 1 % of the best known plan after one second. */
export function searchTime(stops: number): number {
  return Math.min(3000, Math.max(300, stops * 10));
}

/** `solvePlan` in a thread of its own, so that the server goes on answering. */
export function searchPlan(problem: PlanProblem, options: SolveOptions = {}): Promise<Plan> {
  return new Promise((resolve, reject) => {
    const thread = new Worker(THREAD, {
      eval: true,
      workerData: { planner: import.meta.resolve('@homer-io/shared/planning'), problem, options: { ms: searchTime(problem.jobs.length), ...options } },
    });
    thread.once('message', resolve);
    thread.once('error', reject);
    thread.once('exit', (code) => reject(new Error(`The planner stopped with code ${code}`)));
  });
}

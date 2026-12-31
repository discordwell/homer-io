import { describe, expect, it } from 'vitest';
import { bestMove, comparePlans, moveJob, planAgain, solvePlan, timePlan, timeRoute, weigh, type Plan, type PlanProblem } from '../planning/index.js';

/** Places on a line, one minute and one kilometer apart; vans start and end at 0. */
function day(places: number[], extra: Partial<PlanProblem['jobs'][number]>[] = [], vans = 2): PlanProblem {
  const at = [0, ...places];
  const grid = (f: number) => at.map((a) => at.map((b) => Math.abs(a - b) * f));
  return {
    travel: { seconds: grid(60), meters: grid(1000) },
    jobs: places.map((_, i) => ({ id: `j${i}`, place: i + 1, service: 300, ...extra[i] })),
    vans: Array.from({ length: vans }, (_, i) => ({ id: `v${i}`, start: 0, end: 0, shift: [0, 8 * 3600] as [number, number] })),
  };
}

describe('solvePlan', () => {
  // The planner before this one never read the windows and gave each order to the nearest van.
  it('keeps promised windows', () => {
    const late = [6 * 3600, 7 * 3600] as [number, number];
    const early = [0, 1800] as [number, number];
    const problem = day([5, 6, 7, -5, -6, -7], [{ window: late }, { window: early }, {}, { window: early }, {}, { window: late }], 1);
    const [t] = timePlan(problem, solvePlan(problem, { rounds: 400 }));
    expect(t.stops).toHaveLength(6);
    expect(t.lateStops).toBe(0);
  });

  it('shares the work between vans that start at the same door', () => {
    const problem = day([20, 21, 22, 23, -20, -21, -22, -23]);
    const plan = solvePlan(problem, { rounds: 400 });
    expect(plan.routes.v0).toHaveLength(4);
    expect(plan.routes.v1).toHaveLength(4);
  });

  it('never overloads a van, and says what is left', () => {
    const problem = day([1, 2, 3], [{ load: { count: 2 } }, { load: { count: 2 } }, { load: { count: 2 }, priority: 5 }], 1);
    problem.vans[0].capacity = { count: 4 };
    const plan = solvePlan(problem, { rounds: 200 });
    expect(plan.left).toHaveLength(1);
    expect(plan.routes.v0).toContain('j2');
  });

  it('brings an order an hour late rather than leaving it behind', () => {
    const problem = day([1, 40], [{ window: [0, 60], service: 3600 }, { window: [0, 3600] }], 1);
    expect(solvePlan(problem, { rounds: 100 }).left).toEqual([]);
  });

  it('never overlooks an order that has only one place to go', () => {
    const problem = day([5], [], 1);
    for (let seed = 1; seed <= 500; seed++) expect(solvePlan(problem, { rounds: 1, seed }).left).toEqual([]);
  });

  it('respects needs and pins', () => {
    const problem = day([1, 2, 3, 4], [{ needs: ['fridge'] }, { pinnedTo: 'v0' }]);
    problem.vans[1].has = ['fridge'];
    const plan = solvePlan(problem, { rounds: 200 });
    expect(plan.routes.v1).toContain('j0');
    expect(plan.routes.v0).toContain('j1');
  });
});

describe('moving a stop', () => {
  it('quotes exactly what the move then costs', () => {
    const problem = day([10, 12, -10, -12], [{}, { window: [0, 900] }]);
    const plan: Plan = { routes: { v0: ['j0', 'j1'], v1: ['j2', 'j3'] }, left: [] };
    const { index, change, plan: moved } = bestMove(problem, plan, 'j3', 'v0');
    expect(moved).toEqual(moveJob(plan, 'j3', 'v0', index));
    expect(change).toEqual(comparePlans(problem, plan, moved));
    const total = (p: Plan) => timePlan(problem, p).reduce((s, t) => s + t.driveSeconds, 0);
    expect(change.driveSeconds).toBe(total(moved) - total(plan));
  });

  // "Best, +10 min" made a driver come five hours earlier, only to wait for her afternoon customers.
  describe('for a van that starts in the afternoon', () => {
    const afternoon = [5 * 3600, 7 * 3600] as [number, number];
    const problem = day([10, 11, -12, 12], [{ window: afternoon }, { window: afternoon }, {}, {}]);
    const plan: Plan = { routes: { v0: ['j0', 'j1'], v1: ['j2'] }, left: ['j3'] };

    it('does not begin the day earlier for a stop at any time', () => {
      const { change, plan: moved } = bestMove(problem, plan, 'j3', 'v0');
      expect(timeRoute(problem, 'v0', moved.routes.v0).depart).toBeGreaterThan(4 * 3600);
      expect(change.dayLonger).toBeLessThan(900);
    });

    it('says how much longer the day gets for a stop in the morning, and prefers a van that is out then', () => {
      const early = { ...problem, jobs: problem.jobs.map((j) => (j.id === 'j3' ? { ...j, window: [0, 3600] as [number, number] } : j)) };
      const [late, morning] = ['v0', 'v1'].map((v) => bestMove(early, plan, 'j3', v).change);
      expect(late.dayLonger).toBeGreaterThan(4 * 3600);
      expect(morning.driveSeconds).toBeGreaterThan(late.driveSeconds);
      expect(weigh(morning)).toBeLessThan(weigh(late));
    });
  });

  it('keeps half an hour of a promise in hand when the van leaves later', () => {
    const t = timeRoute(day([10, 12], [{ window: [0, 2 * 3600] }, { window: [6 * 3600, 7 * 3600] }]), 'v0', ['j0', 'j1']);
    expect(t.stops[0].start).toBe(1.5 * 3600);
    expect(t.stops[1]).toMatchObject({ start: 6 * 3600, late: 0 });
  });

  it('leaves the yard late enough not to wait at the first door', () => {
    const t = timeRoute(day([10], [{ window: [3600, 7200] }]), 'v0', ['j0']);
    expect(t.depart).toBe(3000);
    expect(t.stops[0]).toMatchObject({ arrive: 3600, start: 3600, late: 0 });
  });
});

/** "Plan 12 more" moved stops between the vans that already had them, and Tidy up changed routes the drivers had. */
describe('planning a day again', () => {
  const problem = day([10, 11, -10, -11, 12, -12, 13], [], 3);
  // Crossed on purpose: each van has a stop on the side of the other.
  const plan: Plan = { routes: { v0: ['j0', 'j2'], v1: ['j1', 'j3'], v2: [] }, left: ['j4', 'j5'] };
  problem.jobs = problem.jobs.slice(0, 6);
  const again = (d: Partial<Parameters<typeof planAgain>[0]>, rearrange: boolean) => {
    const next = planAgain({ problem, plan, pinned: [], sent: [], ...d }, rearrange);
    return next.finish(solvePlan(next.problem, { rounds: 400 }));
  };

  it('gives the rest a van and leaves every other stop on its own', () => {
    const next = again({}, false);
    expect(next.left).toEqual([]);
    expect(next.routes.v0).toEqual(expect.arrayContaining(['j0', 'j2']));
    expect(next.routes.v1).toEqual(expect.arrayContaining(['j1', 'j3']));
  });

  it('keeps a stop on its van also when that van is too full or hours late', () => {
    const full = { ...problem, jobs: problem.jobs.map((j) => ({ ...j, load: { weight: 0.1 }, window: j.id === 'j2' ? [0, 1] as [number, number] : undefined, service: 4 * 3600 })), vans: problem.vans.map((v) => ({ ...v, capacity: { weight: 0.15 }, maxStops: 1 })) };
    const next = again({ problem: full }, false);
    expect([...next.routes.v0].sort()).toEqual(['j0', 'j2']);
    expect([...next.routes.v1].sort()).toEqual(['j1', 'j3']);
    expect(next.routes.v2).toHaveLength(1);
  });

  it('rearranges when asked, but not what was placed by hand or is with the driver', () => {
    expect(again({}, true).routes).not.toEqual(again({}, false).routes);
    const next = again({ pinned: ['j3'], sent: ['v0'] }, true);
    expect(next.routes.v0).toEqual(['j0', 'j2']);
    expect(next.routes.v1).toContain('j3');
    expect([...next.routes.v1, ...next.routes.v2].sort()).toEqual(['j1', 'j3', 'j4', 'j5']);
  });
});

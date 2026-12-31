import { bestMove, canCarry, moveJob, solvePlan, timePlan, timeRoute, type Plan, type PlanProblem } from '@homer-io/shared/planning';
import { CLOSES, MINUTE, OPENS, problemOf, type DayData, type DayOrder } from './day-data.js';

/**
 * Plays one shop's morning from the first order to the last van back. The whole
 * day is computed at once and is a pure function of the choices made, so any
 * moment can be shown, and changing a choice replays the day from the start.
 */

export type LateChoice = 'meet' | 'reorder' | 'text';
export type HomeChoice = 'again' | 'neighbor';

/** What goes wrong today: van `van` stands still for `lasts` seconds on the way to its stop `stop`; nobody opens at `absent`. */
export interface Story {
  van: string;
  stop: number;
  lasts: number;
  absent: string;
}

export interface Choices {
  plan?: Plan;
  late?: LateChoice;
  home?: HomeChoice;
  /** Texts the visitor had sent to everyone waiting for a van. */
  texts?: { t: number; van: string; count: number }[];
}

interface Drive {
  kind: 'drive';
  from: number;
  to: number;
  a: number;
  b: number;
  job: string | null;
  /** The van stands still here for a while. */
  stuck?: { from: number; to: number };
}

interface Stop {
  kind: 'stop';
  from: number;
  to: number;
  job: string;
  place: number;
  result: 'delivered' | 'nobody' | 'neighbor' | 'handover';
}

type Segment = Drive | Stop;

interface Line {
  van: string;
  segments: Segment[];
  /** What the driver still has to do after the current stop, and since when. */
  queues: { t: number; jobs: string[] }[];
  queue: string[];
  clock: number;
  place: number;
}

export type EventKind = 'order' | 'planned' | 'out' | 'delivered' | 'stuck' | 'fixed' | 'nobody' | 'reply' | 'text' | 'back' | 'closed';

export interface DayEvent {
  t: number;
  kind: EventKind;
  van?: string;
  job?: string;
  text: string;
}

export interface DecisionOption {
  id: LateChoice | HomeChoice;
  label: string;
  cost: string;
  /** Customers who still get it late. */
  late: number;
  /** Extra minutes on the road. */
  extra: number;
}

export interface Decision {
  id: 'late' | 'home';
  from: number;
  /** Decides itself here if nobody does. */
  until: number;
  van: string;
  job?: string;
  title: string;
  text: string;
  options: DecisionOption[];
}

export interface Chapter {
  id: 'orders' | 'plan' | 'road' | 'late' | 'home' | 'closed';
  label: string;
  t: number;
}

export interface Day {
  data: DayData;
  problem: PlanProblem;
  plan: Plan;
  /** From here on `problem` holds the new time for the customer who was not home. */
  retimed: number;
  lines: Line[];
  events: DayEvent[];
  decisions: Decision[];
  chapters: Chapter[];
  begins: number;
  planned: number;
  ends: number;
}

const FIRST_ORDER = 7 * 3600 + 40 * MINUTE;
const PLANNED = OPENS - 12 * MINUTE;
/** A few minutes over the promise is not "late" to anybody. */
const GRACE = 5 * MINUTE;
const NOTICED_AFTER = 3 * MINUTE;
const TIME_TO_DECIDE = 2 * MINUTE;

const minutes = (s: number) => Math.max(1, Math.round(s / MINUTE));
export const first = (name: string) => name.split(' ')[0];

const plans = new WeakMap<DayData, Plan>();
export function firstPlan(data: DayData): Plan {
  let plan = plans.get(data);
  if (!plan) plans.set(data, (plan = solvePlan(problemOf(data), { rounds: 1500, fairness: 0.6 })));
  return plan;
}

/** Commits the van to stops until its clock passes t. */
function advance(line: Line, problem: PlanProblem, t: number, results: Map<string, Stop['result']>) {
  while (line.clock < t && line.queue.length > 0) {
    const id = line.queue[0];
    const handover = id.startsWith('meet:');
    const job = problem.jobs.find((j) => j.id === id)!;
    const drive = problem.travel.seconds[line.place][job.place];
    const from = line.clock;
    const arrive = from + drive;
    const start = Math.max(arrive, job.window?.[0] ?? arrive);
    const result = handover ? 'handover' : results.get(id) ?? 'delivered';
    results.delete(id);
    line.segments.push({ kind: 'drive', from, to: arrive, a: line.place, b: job.place, job: id });
    line.segments.push({ kind: 'stop', from: arrive, to: start + (result === 'delivered' || handover ? job.service : 6 * MINUTE), job: id, place: job.place, result });
    line.queue = line.queue.slice(1);
    line.clock = line.segments[line.segments.length - 1].to;
    line.place = job.place;
    line.queues.push({ t: from, jobs: line.queue });
  }
}

/** The rest of the day as a planning problem: every van starts where it ends up next. */
function restOf(problem: PlanProblem, lines: Line[]): { problem: PlanProblem; plan: Plan } {
  return {
    problem: { ...problem, vans: problem.vans.map((v, i) => ({ ...v, start: lines[i].place, shift: [lines[i].clock, v.shift[1]] as [number, number], capacity: undefined })) },
    plan: { routes: Object.fromEntries(lines.map((l) => [l.van, l.queue])), left: [] },
  };
}

function setQueue(line: Line, t: number, jobs: string[]) {
  line.queue = jobs;
  line.queues.push({ t, jobs });
}

const newLines = (data: DayData, problem: PlanProblem, plan: Plan): Line[] => data.vans.map((v, i) => {
  const jobs = plan.routes[v.id] ?? [];
  const depart = Math.max(OPENS + i * 40, timeRoute(problem, v.id, jobs).depart);
  return { van: v.id, segments: [], queues: [{ t: 0, jobs }], queue: jobs, clock: depart, place: 0 };
});

export function playDay(data: DayData, choices: Choices = {}, story: Story = data.story): Day {
  let problem = problemOf(data);
  const plan = choices.plan ?? firstPlan(data);
  const orderOf = (id: string) => data.orders.find((o) => o.id === id) as DayOrder;
  const vanName = (id: string) => data.vans.find((v) => v.id === id)!.name;
  const events: DayEvent[] = [];
  const decisions: Decision[] = [];
  const lines = newLines(data, problem, plan);
  const results = new Map<string, Stop['result']>();
  const lateIn = (p: PlanProblem, r: Plan) => timePlan(p, r).flatMap((x) => x.stops).filter((s) => s.late > GRACE);

  data.orders.forEach((o, i) => events.push({
    t: FIRST_ORDER + (i / data.orders.length) * (PLANNED - FIRST_ORDER - 4 * MINUTE), kind: 'order', job: o.id, text: `${o.item} for ${o.name}`,
  }));
  events.push({ t: PLANNED, kind: 'planned', text: `${data.orders.length} orders planned on ${data.vans.length} vans` });
  lines.forEach((l) => { if (l.queue.length) events.push({ t: l.clock, kind: 'out', van: l.van, text: `${vanName(l.van)} leaves with ${l.queue.length} orders` }); });

  // One van stands still.
  // A plan made by hand may leave the story's van too little to do; then it happens to the busiest.
  const slow = lines.find((l) => l.van === story.van && l.queue.length > story.stop + 1) ?? [...lines].sort((a, b) => b.queue.length - a.queue.length)[0];
  const stuckAt = Math.min(story.stop, slow.queue.length - 1);
  while (slow.segments.length < stuckAt * 2 + 2 && slow.queue.length) advance(slow, problem, slow.clock + 1, results);
  const drive = slow.segments[slow.segments.length - 2] as Drive;
  const arrival = slow.segments[slow.segments.length - 1] as Stop;
  const stuckFrom = drive.from + (drive.to - drive.from) * 0.8;
  const noticed = stuckFrom + NOTICED_AFTER;
  const decided = noticed + TIME_TO_DECIDE;
  drive.stuck = { from: stuckFrom, to: stuckFrom + story.lasts };
  drive.to += story.lasts;
  const work = arrival.to - Math.max(arrival.from, problem.jobs.find((j) => j.id === arrival.job)?.window?.[0] ?? 0);
  arrival.from += story.lasts;
  arrival.to = arrival.from + work;
  slow.clock = arrival.to;
  lines.forEach((l) => { if (l !== slow) advance(l, problem, decided, results); });

  const before = restOf(problem, lines);
  const lateIfNothing = lateIn(before.problem, before.plan);
  // The stop it is driving to waits in any case; nobody else can bring it.
  const promise = problem.jobs.find((j) => j.id === arrival.job)?.window?.[1] ?? Infinity;
  const held = arrival.from - promise > GRACE ? [{ late: arrival.from - promise }] : [];
  const name = first(vanName(slow.van));

  // The other van meets this one, takes the stops that would be late, and carries on.
  const meetId = `meet:${slow.van}`;
  const withMeet: PlanProblem = { ...problem, jobs: [...problem.jobs, { id: meetId, place: drive.b, service: 4 * MINUTE }] };
  const rest = restOf(withMeet, lines);
  let meet: { plan: Plan; van: string; extra: number; late: number } | null = null;
  for (const other of lines) {
    const van = problem.vans.find((v) => v.id === other.van)!;
    // A van that is done is on its way home and has nothing else to give up.
    if (other === slow || other.queue.length === 0 || lateIfNothing.length === 0) continue;
    if (!lateIfNothing.every((l) => canCarry(van, problem.jobs.find((j) => j.id === l.jobId)!))) continue;
    const mine = rest.plan.routes[other.van];
    for (let i = 0; i <= Math.min(1, mine.length); i++) {
      let next = moveJob(rest.plan, meetId, other.van, i);
      let at = i + 1;
      for (const s of lateIfNothing) {
        // Only places after the meeting: before it, the parcel is in the other van.
        let best: { plan: Plan; cost: number } | null = null;
        const length = next.routes[other.van].length;
        for (let k = at; k <= length; k++) {
          const p = moveJob(next, s.jobId, other.van, k);
          const t = timeRoute(rest.problem, other.van, p.routes[other.van]);
          const cost = t.driveSeconds + 20 * t.lateSeconds;
          if (!best || cost < best.cost) best = { plan: p, cost };
        }
        next = best!.plan;
        at = i + 1;
      }
      const t = timeRoute(rest.problem, other.van, next.routes[other.van]);
      const met = t.stops.find((s) => s.jobId === meetId)!;
      if (met.arrive > drive.stuck.to + 10 * MINUTE) continue;
      const extra = t.back - timeRoute(rest.problem, other.van, mine).back;
      const late = lateIn(rest.problem, next).length;
      if (!meet || late < meet.late || (late === meet.late && extra < meet.extra)) meet = { plan: next, van: other.van, extra, late };
    }
  }

  const ownBest = solvePlan({ ...before.problem, vans: [before.problem.vans.find((v) => v.id === slow.van)!], jobs: before.problem.jobs.filter((j) => slow.queue.includes(j.id)) }, { rounds: 300, fairness: 0 });
  const reordered: Plan = { routes: { ...before.plan.routes, [slow.van]: [...ownBest.routes[slow.van], ...ownBest.left] }, left: [] };
  const lateReordered = lateIn(before.problem, reordered);
  const lateText = (of: { late: number }[]) => of.length === 0 ? 'nobody late' : `${of.length} late, up to ${minutes(Math.max(...of.map((s) => s.late)))} min`;

  const backAt = (p: Plan) => timeRoute(before.problem, slow.van, p.routes[slow.van]).back;
  const options: DecisionOption[] = [{
    id: 'text', label: 'Text the new times', cost: lateText([...held, ...lateIfNothing]), late: held.length + lateIfNothing.length, extra: 0,
  }];
  if (meet && meet.late < lateIfNothing.length) {
    const helper = first(vanName(meet.van));
    options.push({
      id: 'meet', label: `${helper} takes ${lateIfNothing.length} ${lateIfNothing.length === 1 ? 'stop' : 'stops'}`,
      cost: `+${minutes(meet.extra)} min for ${helper}, ${meet.late + held.length === 0 ? 'nobody late' : `${meet.late + held.length} late`}`, late: meet.late + held.length, extra: minutes(meet.extra),
    });
  }
  if (lateReordered.length < lateIfNothing.length) {
    const extra = Math.max(0, backAt(reordered) - backAt(before.plan)) / MINUTE;
    options.push({
      id: 'reorder', label: 'Promised stops first',
      cost: `${extra < 1 ? '' : `+${Math.round(extra)} min for ${name}, `}${lateText([...held, ...lateReordered])}`, late: held.length + lateReordered.length, extra,
    });
  }
  options.sort((a, b) => a.late - b.late || a.extra - b.extra);
  const late = options.find((o) => o.id === choices.late)?.id ?? options[0].id;

  events.push({ t: noticed, kind: 'stuck', van: slow.van, text: `${name} is not moving` });
  decisions.push({
    id: 'late', from: noticed, until: decided, van: slow.van,
    title: `${name} is stuck`,
    text: `“About ${minutes(drive.stuck.to - noticed)} more minutes.” ${options[options.length - 1].late ? `${options.find((o) => o.id === 'text')!.late} would get it late.` : 'Everyone after that waits a little.'}`,
    options,
  });

  if (late === 'meet' && meet) {
    problem = withMeet;
    const helper = first(vanName(meet.van));
    lines.forEach((l) => { if (meet.plan.routes[l.van].join() !== l.queue.join()) setQueue(l, decided, meet.plan.routes[l.van]); });
    events.push({ t: decided, kind: 'fixed', van: meet.van, text: `${helper} meets ${name} and takes ${lateIfNothing.length} stops` });
  } else if (late === 'reorder') {
    setQueue(slow, decided, reordered.routes[slow.van]);
    events.push({ t: decided, kind: 'fixed', van: slow.van, text: `${name} does the promised stops first` });
  }
  for (const s of late === 'text' ? lateIfNothing : late === 'reorder' ? lateReordered : []) {
    events.push({ t: decided + 20, kind: 'text', job: s.jobId, text: `To ${orderOf(s.jobId).name}: about ${minutes(s.late)} min later than promised. Sorry!` });
  }

  // One customer is not home.
  let retimed = Infinity;
  let missed: { line: Line; job: string } | null = null;
  for (const l of lines) {
    // The van that has it drives up to this stop; a plan made by hand may have it earlier in the day.
    if (!l.queue.includes(story.absent)) continue;
    while (l.queue[0] !== story.absent) advance(l, problem, l.clock + 1, results);
    missed = { line: l, job: story.absent };
  }
  if (missed) {
    const { line, job } = missed;
    const o = orderOf(job);
    const who = first(vanName(line.van));
    results.set(job, 'nobody');
    advance(line, problem, line.clock + 1, results);
    const stop = line.segments[line.segments.length - 1] as Stop;
    const asked = stop.from + 1.5 * MINUTE;
    const answer = stop.from + 5 * MINUTE;
    lines.forEach((l) => { if (l !== line) advance(l, problem, answer, results); });
    const back = Math.ceil((answer + 35 * MINUTE) / (15 * MINUTE)) * 15 * MINUTE;
    const jobs = problem.jobs.map((j) => (j.id === job ? { ...j, window: [back, CLOSES] as [number, number] } : j));
    const later = restOf({ ...problem, jobs }, lines);
    const again = bestMove(later.problem, { ...later.plan, left: [job] }, job, line.van);
    const extra = timeRoute(later.problem, line.van, again.plan.routes[line.van]).back - timeRoute(later.problem, line.van, line.queue).back;
    const home = choices.home ?? 'again';
    events.push({ t: asked, kind: 'nobody', van: line.van, job, text: `Nobody home at ${o.name.replace(/\.$/, '')}. Text sent.` });
    events.push({ t: asked + 1.5 * MINUTE, kind: 'reply', job, text: `${first(o.name)}: I am back at ${clockText(back)}. No. ${neighborOf(o)} can take it too.` });
    decisions.push({
      id: 'home', from: asked + 1.5 * MINUTE, until: answer, van: line.van, job,
      title: `Nobody home at ${o.name}`,
      text: `“I am back at ${clockText(back)}. No. ${neighborOf(o)} can take it too.”`,
      options: [
        { id: 'again', label: `Again after ${clockText(back)}`, cost: extra < 45 ? 'no extra time' : `+${minutes(extra)} min for ${who}`, late: 0, extra: extra / MINUTE },
        { id: 'neighbor', label: 'Leave it next door', cost: 'done now', late: 0, extra: 0 },
      ],
    });
    if (home === 'neighbor') {
      stop.result = 'neighbor';
      events.push({ t: stop.to, kind: 'delivered', van: line.van, job, text: `Left with no. ${neighborOf(o)} for ${o.name}` });
    } else {
      problem = { ...problem, jobs };
      retimed = answer;
      setQueue(line, answer, again.plan.routes[line.van]);
      events.push({ t: answer, kind: 'fixed', van: line.van, job, text: `${who} comes again after ${clockText(back)}` });
    }
  }

  for (const l of lines) {
    advance(l, problem, Infinity, results);
    const home = problem.travel.seconds[l.place][0];
    l.segments.push({ kind: 'drive', from: l.clock, to: l.clock + home, a: l.place, b: 0, job: null });
    l.clock += home;
    if (l.place !== 0) events.push({ t: l.clock, kind: 'back', van: l.van, text: `${vanName(l.van)} is back` });
    for (const s of l.segments) {
      if (s.kind === 'stop' && s.result === 'delivered') events.push({ t: s.to, kind: 'delivered', van: l.van, job: s.job, text: `${orderOf(s.job).name}, ${orderOf(s.job).area}` });
    }
  }
  const lastBack = Math.max(...lines.map((l) => l.clock));
  const ends = lastBack + 2 * MINUTE;
  events.push({ t: lastBack, kind: 'closed', text: 'Day closed' });
  for (const m of choices.texts ?? []) events.push({ t: m.t, kind: 'fixed', van: m.van, text: `${m.count} ${m.count === 1 ? 'text' : 'texts'} sent: ${first(vanName(m.van))} is on the way` });
  events.sort((a, b) => a.t - b.t);

  const homeDecision = decisions.find((d) => d.id === 'home');
  const chapters: Chapter[] = [
    { id: 'orders', label: 'Orders come in', t: FIRST_ORDER - 30 },
    { id: 'plan', label: 'Planned', t: PLANNED },
    { id: 'road', label: 'On the road', t: Math.min(...lines.filter((l) => l.segments.length > 1).map((l) => l.segments[0].from)) },
    { id: 'late', label: 'One is stuck', t: noticed - 2 * MINUTE },
    ...(homeDecision ? [{ id: 'home' as const, label: 'Nobody home', t: homeDecision.from - 4 * MINUTE }] : []),
    { id: 'closed', label: 'Day closed', t: lastBack - 1 * MINUTE },
  ];
  return { data, problem, plan, retimed, lines, events, decisions, chapters, begins: FIRST_ORDER - 30, planned: PLANNED, ends };
}

export function neighborOf(o: DayOrder): number {
  return Number(o.street.split(' ')[0]) + 2;
}

export function clockText(t: number): string {
  const m = Math.round(t / MINUTE);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

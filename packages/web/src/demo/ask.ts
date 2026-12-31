import { bestMove, solvePlan, timePlan, type PlanProblem } from '@homer-io/shared/planning';
import { MINUTE, problemOf } from './day-data.js';
import { clockText, first, type Day } from './day.js';
import type { Now, OrderNow, VanNow } from './now.js';

/**
 * Answers questions about the running demo day from its own state. The real
 * copilot asks a language model; here a handful of questions is understood.
 */
export interface Answer {
  text: string;
  /** Van to point at on the map. */
  van?: string;
  /** Something Homer would do after a yes. */
  offer?: { label: string; done: string; texts: { van: string; count: number } };
}

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
const list = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
const later = (s: number) => `${Math.max(1, Math.round(s / MINUTE))} min`;

function vanLine(v: VanNow, now: Now): string {
  const name = first(v.name);
  const to = v.job ? now.orders.get(v.job) : undefined;
  if (v.state === 'shop') return `${name} has not left yet. ${v.total} stops.`;
  if (v.state === 'back') return `${name} is back at the shop. ${v.served} delivered.`;
  if (v.state === 'stuck') return `${name} has been standing still for ${later(v.still)}. ${v.ahead.length + 1} stops to go.`;
  if (v.state === 'door' && to) return `${name} is at ${to.order.name}, ${to.order.area}. ${v.ahead.length} stops to go.`;
  if (to) return `${name} is on the way to ${to.order.name}, ${to.order.area}: there at ${clockText(to.time)}. Then ${v.ahead.length} more.`;
  return `${name} is on the way back to the shop.`;
}

function orderLine(o: OrderNow, now: Now): string {
  const who = o.order.name;
  if (o.state === 'open') return `${who} is not planned yet.`;
  if (o.state === 'delivered') return `${who} got it at ${clockText(o.time)}.`;
  if (o.state === 'neighbor') return `Next door has it for ${who} since ${clockText(o.time)}.`;
  const van = now.vans.find((v) => v.id === o.van)!;
  const stops = o.before === 0 ? 'the next stop' : `${o.before} ${o.before === 1 ? 'stop' : 'stops'} before that`;
  return `${who} gets it at ${clockText(o.time)} from ${first(van.name)}, ${stops}.${o.late ? ' That is later than promised.' : ''}`;
}

/** Would one more stop in this area fit before the vans are done, and with whom? */
function oneMore(day: Day, now: Now, area: string, by: number | null): Answer {
  const near = day.data.orders.findIndex((o) => plain(o.area) === plain(area));
  const problem: PlanProblem = {
    ...day.problem,
    jobs: [...day.problem.jobs, { id: 'new', place: near + 1, service: 5 * MINUTE, window: by ? [now.t, by] : undefined }],
    vans: day.problem.vans.map((v) => {
      const van = now.vans.find((x) => x.id === v.id)!;
      const job = day.problem.jobs.find((j) => j.id === van.job);
      const at = van.job ? now.orders.get(van.job)?.time ?? now.t : now.t;
      return { ...v, start: job?.place ?? 0, shift: [Math.max(now.t, at) + (job?.service ?? 0), v.shift[1]], capacity: undefined };
    }),
  };
  const plan = { routes: Object.fromEntries(now.vans.map((v) => [v.id, v.ahead])), left: ['new'] };
  const tries = now.vans.filter((v) => v.state !== 'back' && v.state !== 'stuck').map((v) => ({ van: v, ...bestMove(problem, plan, 'new', v.id) }));
  const best = tries.sort((a, b) => a.change.lateSeconds - b.change.lateSeconds || a.change.driveSeconds - b.change.driveSeconds)[0];
  if (!best) return { text: 'Every van is back. It would be a trip of its own.' };
  const cost = `+${later(best.change.driveSeconds + 5 * MINUTE)} for ${first(best.van.name)}`;
  if (best.change.lateStops > 0) return { text: `Not without making somebody late. The closest is ${first(best.van.name)}: ${cost}.`, van: best.van.id };
  return { text: `Yes. ${first(best.van.name)} passes near ${area}: ${cost}, nobody gets late.`, van: best.van.id };
}

/** The same morning without one driver, planned anew. */
function without(day: Day, van: VanNow): Answer {
  const all = problemOf(day.data);
  const problem = { ...all, vans: all.vans.filter((v) => v.id !== van.id).map((v) => ({ ...v, capacity: undefined })) };
  const plan = solvePlan(problem, { rounds: 500, fairness: 0.6 });
  const times = timePlan(problem, plan);
  const late = times.reduce((n, t) => n + t.stops.filter((s) => s.late > 5 * MINUTE).length, 0) + plan.left.length;
  const others = day.data.vans.filter((v) => v.id !== van.id).map((v) => first(v.name));
  const mine = day.plan.routes[van.id].length;
  return { text: `${list(others)} can take the ${mine} stops of ${first(van.name)}. Back by ${clockText(Math.max(...times.map((t) => t.back)))}, ${late ? `${late} late` : 'nobody late'}.` };
}

/** Who is nearest to a neighborhood, as the crow flies. */
function nearest(day: Day, now: Now, area: string): Answer {
  const [x, y] = day.data.orders.find((o) => o.area === area)!.at;
  const miles = (v: VanNow) => Math.hypot((v.at[0] - x) * 54.6, (v.at[1] - y) * 69);
  const van = [...now.vans].filter((v) => v.state !== 'back').sort((a, b) => miles(a) - miles(b))[0];
  if (!van) return { text: 'Every van is back at the shop.' };
  return { text: `${first(van.name)}, ${miles(van).toFixed(1)} miles from ${area}. ${vanLine(van, now)}`, van: van.id };
}

export function suggestions(day: Day, now: Now): string[] {
  const out: string[] = [];
  const slow = now.vans.find((v) => v.state === 'stuck') ?? now.vans.find((v) => v.late > 0);
  if (slow) out.push('Who is late?', `Text everyone waiting for ${first(slow.name)}`);
  const waiting = [...now.orders.values()].filter((o) => o.state === 'planned' && o.before > 1);
  const van = now.vans.find((v) => v.state === 'driving' && v.job) ?? now.vans[0];
  out.push(`Where is ${first(van.name)}?`);
  if (waiting.length) out.push(`When does ${waiting[waiting.length >> 1].order.name} get it?`);
  if (!slow) out.push(`What if ${first(now.vans[1].name)} is sick?`);
  out.push('One more to Noe Valley?');
  return out.slice(0, 4);
}

export function answer(day: Day, now: Now, question: string): Answer {
  const q = ` ${plain(question)} `;
  const van = now.vans.find((v) => q.includes(` ${plain(first(v.name))} `));
  const order = [...now.orders.values()].find((o) => q.includes(` ${plain(o.order.name)} `))
    ?? [...now.orders.values()].find((o) => q.includes(` ${plain(first(o.order.name))} `) && !van);
  const waiting = (v: VanNow) => [...now.orders.values()].filter((o) => o.van === v.id && (o.state === 'planned' || o.state === 'next'));

  const area = day.data.orders.find((o) => q.includes(` ${plain(o.area)} `))?.area;
  if (van && /\b(sick|ill|off|without|absent|holiday)\b/.test(q)) return without(day, van);
  if (area && /\b(closest|nearest|near|nearby|close)\b/.test(q)) return nearest(day, now, area);
  if (/\b(text|tell|message|notify|write)\b/.test(q) && van) {
    const people = waiting(van);
    if (!people.length) return { text: `Nobody is waiting for ${first(van.name)}.`, van: van.id };
    return {
      text: `${people.length} ${people.length === 1 ? 'text' : 'texts'}: “${first(van.name)} is on the way to you, at about ${clockText(people[0].time)}.” Each with its own time.`, van: van.id,
      offer: { label: `Send ${people.length}`, done: 'Sent.', texts: { van: van.id, count: people.length } },
    };
  }
  if (/\b(late|behind|delay|delayed|trouble|wrong|problem)\b/.test(q)) {
    const late = [...now.orders.values()].filter((o) => o.late > 0 && o.state !== 'delivered' && o.state !== 'neighbor');
    const slow = now.vans.find((v) => v.state === 'stuck');
    if (late.length) return { text: `${list(late.map((o) => `${o.order.name} (${later(o.late + 5 * MINUTE)})`))} would get it late.${slow ? ` ${vanLine(slow, now)}` : ''}`, van: late[0].van ?? undefined };
    return { text: slow ? `Nobody yet. ${vanLine(slow, now)}` : 'Nobody. Every promise holds.', van: slow?.id };
  }
  if (order) return { text: orderLine(order, now), van: order.van ?? undefined };
  if (van) return { text: vanLine(van, now), van: van.id };
  if (area) {
    const hour = /\bby (\d{1,2})(?: ?(\d\d))?\b/.exec(q);
    return oneMore(day, now, area, hour ? Number(hour[1]) * 3600 + Number(hour[2] ?? 0) * 60 : null);
  }
  if (/\b(add|more|another|extra|new)\b/.test(q)) return { text: 'Where to? Name a neighborhood, such as Noe Valley, and a time if there is one.' };
  if (/\b(how many|left|status|going|today|done|finished|back|when)\b/.test(q)) {
    const open = now.orders.size - now.delivered;
    return { text: open === 0 ? 'All delivered.' : `${now.delivered} delivered, ${open} to go. Last one at about ${clockText(Math.max(...[...now.orders.values()].map((o) => o.time)))}.` };
  }
  return { text: 'This demo knows this one morning. Ask where a driver is, when somebody gets it, who is late, who is near Castro, or what if Sam is sick.' };
}

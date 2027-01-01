import type { Today } from '@homer-io/shared';
import { first } from '../today/words.js';

/** Three things to ask that fit this moment, the most pressing first. `rehearse`: also what hopefully does not happen, to try it. */
export function suggestions(today: Today, asked: string[], rehearse: boolean): string[] {
  const van = (id: string | null) => today.vans.find((v) => v.id === id);
  const late = today.needs.find((n) => n.kind === 'late');
  const missed = today.needs.find((n) => n.kind === 'not_delivered');
  const toPlan = today.needs.find((n) => n.kind === 'to_plan');
  const toSend = today.needs.find((n) => n.kind === 'to_send');
  const out = today.vans.filter((v) => v.state === 'out' && v.round!.stops.filter((s) => s.state === 'open').length > 1);
  const calm = out.find((v) => v.id !== late?.vanId) ?? out[0];
  const waiting = calm?.round!.stops.filter((s) => s.state === 'open')[1];

  const list = [
    toSend && (toSend.rounds === 1 ? 'Send the route out' : `Send the ${toSend.rounds} routes out`),
    late && 'Who is late, and what now?',
    toPlan && (toPlan.count === 1 ? 'Plan the open order' : `Plan the ${toPlan.count} open orders`),
    rehearse && calm && `${first(calm.name)} is sick. Who takes the stops?`,
    missed && `Try ${missed.stop.name} again`,
    late && `Tell ${first(van(late.vanId)!.name)}’s customers it gets later`,
    'How is the day going?',
    calm && `Where is ${first(calm.name)}?`,
    waiting && `When does ${waiting.name} get it?`,
  ].filter((s): s is string => !!s);
  const fresh = list.filter((s) => !asked.includes(s));
  return (fresh.length ? fresh : list).slice(0, 3);
}

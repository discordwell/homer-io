import type { VanCard, VanTiming } from '@homer-io/shared/planning';
import { clock, count, tooMuch } from './words.js';

/** What matters about a van in one line: what is wrong with its route, and always when it is back. */
export function VanMeta({ card, time, shift }: { card: VanCard; time: VanTiming; shift: [from: number, to: number] }) {
  if (!time.stops.length) return <>{card.out ? `Back at ${clock(shift[0])}` : card.hours ? `Free until ${clock(shift[1])}` : 'Free'}</>;
  const bad = time.lateStops ? `${time.lateStops} late` : tooMuch(time.over);
  const back = `back ${clock(time.back)}`;
  return (
    <>
      {bad ? <em>{bad}</em> : time.overtime < 300 && count(time.stops.length, 'stop')}{(bad || time.overtime < 300) && ', '}
      {time.overtime < 300 ? back : <em>{back}{!bad && `, due ${clock(shift[1])}`}</em>}
    </>
  );
}

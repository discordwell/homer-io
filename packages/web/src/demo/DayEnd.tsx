import type { Day } from './day.js';
import type { Now } from './now.js';

export function DayEnd({ day, now, yours, onAgain }: { day: Day; now: Now; yours: number; onAgain: () => void }) {
  const total = day.data.orders.length;
  const hours = day.lines.reduce((s, l) => s + l.clock - l.segments[0].from, 0) / 3600;
  const later = total - now.onTime;
  return (
    <section className="demo-end" role="dialog" aria-label="Day closed">
      <h2>{now.delivered === total ? 'Everyone got theirs.' : `${now.delivered} of ${total} delivered.`}</h2>
      <dl>
        <div><dt>Delivered</dt><dd>{now.delivered}</dd></div>
        <div><dt>On time</dt><dd>{now.onTime}{later > 0 && <small>{later} late</small>}</dd></div>
        <div><dt>Driven</dt><dd>{Math.round(now.meters / 1609)}<small>mi</small></dd></div>
        <div><dt>On the road</dt><dd>{hours.toFixed(1)}<small>h</small></dd></div>
      </dl>
      <button type="button" onClick={onAgain}>{yours ? 'Decide differently' : 'Again, and I decide'}</button>
    </section>
  );
}

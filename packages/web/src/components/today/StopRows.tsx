import type { RouteStop, TodayStop } from '@homer-io/shared';
import { Icon } from '../icons.js';
import { minutes, stateOf, useClock, usePromise } from './words.js';

/** Less than this after the promise is not called late, as while the van is out. */
const LATE_MIN = 5;
const lateBy = (s: TodayStop) => {
  if (s.state !== 'done' || !s.doneAt || !s.promisedUntil) return s.late;
  const late = Math.round((Date.parse(s.doneAt) - Date.parse(s.promisedUntil)) / 60_000);
  return late > LATE_MIN ? late : 0;
};

interface StopRowsProps {
  stops: (TodayStop & Partial<Pick<RouteStop, 'reason' | 'again' | 'proof' | 'parcels'>>)[];
  onProof?: (orderId: string) => void;
}

/** The stops of a round in order: who, promised for when, and when the van is or was there. */
export function StopRows({ stops, onProof }: StopRowsProps) {
  const clock = useClock();
  const promise = usePromise();
  return (
    <ol className="round-stops">
      {stops.map((s) => {
        const late = lateBy(s);
        const promised = promise(s.promisedFrom, s.promisedUntil);
        return (
          <li key={s.id} data-state={stateOf(s)}>
            <b>{s.state === 'done' ? <Icon name="check" size={14} /> : s.state === 'failed' ? <Icon name="close" size={14} /> : s.n}</b>
            <div>
              <strong>{s.name}</strong>
              <span>{s.street}{!!s.parcels && s.parcels > 1 && `, ${s.parcels} parcels`}</span>
              {promised && <span>Promised {promised}</span>}
              {s.state === 'failed' && <em>{s.reason || 'Not delivered'}{s.again && <i>, to be brought again</i>}</em>}
              {late > 0 && <em>{minutes(late)} late</em>}
            </div>
            <div className="round-when">
              <time>{s.doneAt ? clock(s.doneAt) : s.arrives ? clock(s.arrives) : ''}</time>
              {s.proof && onProof && <button type="button" onClick={() => onProof(s.id)}>Proof</button>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

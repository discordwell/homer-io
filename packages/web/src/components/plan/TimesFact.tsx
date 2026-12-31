import { useState } from 'react';
import type { VanDay } from '@homer-io/shared';
import { DAY, clock, written } from './words.js';

interface TimesFactProps {
  label: string;
  value: string;
  bad?: boolean;
  /** Two time fields to begin with, "14:00" or empty. */
  times: [from: string, to: string];
  /** The first field may stay empty: "by noon". */
  anyStart?: boolean;
  /** The day goes on after midnight, so the second time may be the smaller one. */
  overnight?: boolean;
  onSave?: (from: string, to: string) => void;
  /** Answers that are no times, such as "Any time". */
  others: { text: string; pick: () => void }[];
}

/** One line of facts about two times. "Change" opens the fields in its place. */
export function TimesFact({ label, value, bad, times, anyStart, overnight, onSave, others }: TimesFactProps) {
  const [draft, setDraft] = useState<[from: string, to: string] | null>(null);
  const done = (act: () => void) => () => { setDraft(null); act(); };
  if (!draft || !onSave) {
    return (
      <div>
        <dt>{label}</dt>
        <dd className={bad ? 'bad' : undefined}>{value}</dd>
        {onSave && <button type="button" className="pb-plain" onClick={() => setDraft(times)}>Change</button>}
      </div>
    );
  }
  const [from, to] = draft;
  return (
    <div className="pb-times">
      <dt>{label}</dt>
      <dd>
        <form onSubmit={(e) => { e.preventDefault(); done(() => onSave(from, to))(); }}>
          <div>
            <input type="time" aria-label={`${label} from`} value={from} required={!anyStart} onChange={(e) => setDraft([e.target.value, to])} />
            <span>to</span>
            <input type="time" aria-label={`${label} until`} value={to} required min={overnight ? undefined : from || undefined} onChange={(e) => setDraft([from, e.target.value])} />
          </div>
          <div>
            {others.map((o) => <button key={o.text} type="button" className="pb-plain" onClick={done(o.pick)}>{o.text}</button>)}
            <button type="button" className="pb-plain" onClick={() => setDraft(null)}>Cancel</button>
            <button type="submit" className="pb-save">Save</button>
          </div>
        </form>
      </dd>
    </div>
  );
}

/** The hours a van works on this day: the usual ones, others, or none. */
export function VanHours({ workday, hours, onDay }: { workday: [number, number]; hours?: [number, number]; onDay?: (works: VanDay) => void }) {
  const [from, to] = hours ?? workday;
  return (
    <TimesFact label="Works" value={`${clock(from)} – ${clock(to)}`} times={[written(from), written(to)]} overnight={workday[1] > DAY}
      onSave={onDay && ((a, b) => onDay({ from: a, to: b }))}
      others={[...(hours ? [{ text: 'As usual', pick: () => onDay?.('usual') }] : []), { text: 'Day off', pick: () => onDay?.('off') }]} />
  );
}

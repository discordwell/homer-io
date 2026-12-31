import type { VanTiming } from '@homer-io/shared/planning';
import { vanColor } from '../map/van-colors.js';
import type { FullDay } from './board.js';
import { DownIcon, PinIcon, SentIcon } from './icons.js';
import { clock, count, span, tooMuch } from './words.js';

interface VanListProps {
  day: FullDay;
  times: VanTiming[];
  hours: [from: number, to: number];
  open: string | null;
  onOpen: (vanId: string | null) => void;
  onStop: (jobId: string) => void;
  onOff?: (vanId: string) => void;
}

/** The lanes for a narrow screen: a list of vans, each opening to its stops. */
export function VanList({ day, times, hours, open, onOpen, onStop, onOff }: VanListProps) {
  const share = (t: number) => ((t - hours[0]) / (hours[1] - hours[0])) * 100;
  return (
    <ul className="pb-vans">
      {day.problem.vans.map((v, i) => {
        const t = times[i];
        const card = day.vans[v.id];
        const color = vanColor(card.color);
        const bad = t.lateStops > 0 ? `${count(t.lateStops, 'customer')} late` : t.over.length ? tooMuch(t.over) : t.overtime >= 300 ? `${span(t.overtime)} overtime` : '';
        return (
          <li key={v.id} style={{ '--van': color.line, '--ink': color.ink } as React.CSSProperties} data-empty={!t.stops.length || undefined}>
            <button type="button" className="pb-vanrow" aria-expanded={open === v.id} onClick={() => onOpen(open === v.id ? null : v.id)}>
              <span className="pb-tile">{t.stops.length}</span>
              <span className="pb-van-text">
                <b>{card.name}{day.sent.includes(v.id) && <span className="pb-sent"><SentIcon /></span>}</b>
                <span className="pb-meta">
                  {bad ? <em>{bad}</em> : t.stops.length ? `${clock(t.depart)} – ${clock(t.back)}` : card.out ? `Back at ${clock(v.shift[0])}` : 'Free'}
                </span>
              </span>
              <DownIcon />
            </button>
            {t.stops.length > 0 && (
              <div className="pb-strip" aria-hidden="true">
                <i style={{ left: `${share(t.depart)}%`, width: `${share(t.back) - share(t.depart)}%` }} />
                {t.stops.map((s) => <b key={s.jobId} data-late={s.late > 0 || undefined} style={{ left: `${share(s.start)}%` }} />)}
              </div>
            )}
            {open === v.id && <StopList day={day} time={t} onStop={onStop} onOff={onOff && (() => onOff(v.id))} />}
          </li>
        );
      })}
    </ul>
  );
}

interface StopListProps {
  day: FullDay;
  time: VanTiming;
  onStop: (jobId: string) => void;
  onOff?: () => void;
}

/** The stops of one van in order, with times. */
export function StopList({ day, time, onStop, onOff }: StopListProps) {
  return (
    <ol className="pb-stops">
      {time.stops.map((s, n) => (
        <li key={s.jobId}>
          <button type="button" onClick={() => onStop(s.jobId)}>
            <span className="pb-num" data-late={s.late > 0 || undefined}>{n + 1}</span>
            <span className="pb-van-text"><b>{day.stops[s.jobId].name}{day.pinned.includes(s.jobId) && <PinIcon />}</b><span className="pb-meta">{day.stops[s.jobId].street}</span></span>
            <span className="pb-time" data-late={s.late > 0 || undefined}>{clock(s.start)}{s.late > 0 && <small>{span(s.late)} late</small>}</span>
          </button>
        </li>
      ))}
      {onOff && <li><button type="button" className="pb-off" onClick={onOff}>Does not work this day</button></li>}
    </ol>
  );
}

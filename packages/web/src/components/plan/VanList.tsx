import type { VanDay } from '@homer-io/shared';
import type { VanTiming } from '@homer-io/shared/planning';
import { vanColor } from '../map/van-colors.js';
import type { FullDay } from './board.js';
import { DownIcon, PinIcon, SentIcon } from './icons.js';
import { VanHours } from './TimesFact.js';
import { VanMeta } from './VanMeta.js';
import { clock, span } from './words.js';

interface VanListProps {
  day: FullDay;
  times: VanTiming[];
  hours: [from: number, to: number];
  open: string | null;
  onOpen: (vanId: string | null) => void;
  onStop: (jobId: string) => void;
  onVanDay?: (vanId: string, works: VanDay) => void;
  /** While somebody searches: only these stops, and every van that has one of them. */
  found: Set<string> | null;
}

/** The lanes for a narrow screen: a list of vans, each opening to its stops. */
export function VanList({ day, times, hours, open, onOpen, onStop, onVanDay, found }: VanListProps) {
  const share = (t: number) => ((t - hours[0]) / (hours[1] - hours[0])) * 100;
  return (
    <ul className="pb-vans">
      {day.problem.vans.map((v, i) => {
        const t = times[i];
        const card = day.vans[v.id];
        const color = vanColor(card.color);
        const fine = t.stops.length > 0 && !t.lateStops && !t.over.length && t.overtime < 300;
        if (found && !t.stops.some((s) => found.has(s.jobId))) return null;
        const shown = open === v.id || !!found;
        return (
          <li key={v.id} style={{ '--van': color.line, '--ink': color.ink } as React.CSSProperties} data-empty={!t.stops.length || undefined}>
            <button type="button" className="pb-vanrow" aria-expanded={shown} onClick={() => onOpen(open === v.id ? null : v.id)}>
              <span className="pb-tile">{t.stops.length}</span>
              <span className="pb-van-text">
                <b>{card.name}{day.sent.includes(v.id) && <span className="pb-sent"><SentIcon /></span>}</b>
                <span className="pb-meta">
                  {fine ? `${clock(t.depart)} – ${clock(t.back)}` : <VanMeta card={card} time={t} shift={v.shift} />}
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
            {open === v.id && onVanDay && !found && <dl className="pb-facts"><VanHours workday={day.workday} hours={card.hours} onDay={(works) => onVanDay(v.id, works)} /></dl>}
            {shown && <StopList day={day} time={t} onStop={onStop} found={found} />}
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
  found?: Set<string> | null;
}

/** The stops of one van in order, with times. */
export function StopList({ day, time, onStop, found }: StopListProps) {
  return (
    <ol className="pb-stops">
      {time.stops.map((s, n) => (!found || found.has(s.jobId)) && (
        <li key={s.jobId}>
          <button type="button" onClick={() => onStop(s.jobId)}>
            <span className="pb-num" data-late={s.late > 0 || undefined}>{n + 1}</span>
            <span className="pb-van-text"><b>{day.stops[s.jobId].name}{day.pinned.includes(s.jobId) && <PinIcon />}</b><span className="pb-meta">{day.stops[s.jobId].street}</span></span>
            <span className="pb-time" data-late={s.late > 0 || undefined}>{clock(s.start)}{s.late > 0 && <small>{span(s.late)} late</small>}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

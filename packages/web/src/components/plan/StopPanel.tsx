import { useEffect, useMemo, useRef } from 'react';
import { weigh, type VanTiming } from '@homer-io/shared/planning';
import { vanColor } from '../map/van-colors.js';
import type { FullDay, Quote } from './board.js';
import { CloseIcon, EarlierIcon, LaterIcon, PhoneIcon } from './icons.js';
import { StopList } from './VanList.js';
import { clock, costInWords, count, far, span } from './words.js';

interface StopPanelProps {
  day: FullDay;
  times: VanTiming[];
  jobId: string;
  ownVan: string | null;
  quotes: Map<string, Quote>;
  onMove: (vanId: string | null) => void;
  /** One place earlier (-1) or later (1) in its own route. */
  onShift: (by: -1 | 1) => void;
  onPreview: (vanId: string | null) => void;
  onClose: () => void;
}

/** One stop: who, when, and what each other van would cost. */
export function StopPanel({ day, times, jobId, ownVan, quotes, onMove, onShift, onPreview, onClose }: StopPanelProps) {
  const card = day.stops[jobId];
  const job = day.problem.jobs.find((j) => j.id === jobId)!;
  const own = times.find((t) => t.vanId === ownVan);
  const place = own?.stops.findIndex((s) => s.jobId === jobId) ?? -1;
  const stop = own?.stops[place];
  const index = (v: string) => day.problem.vans.findIndex((x) => x.id === v);
  const sorted = useMemo(() => [...quotes].sort(([, a], [, b]) =>
    a.lacks.length - b.lacks.length || a.change.over.length - b.change.over.length || weigh(a.change) - weigh(b.change)), [quotes]);

  return (
    <Panel title={card.name} onClose={onClose}>
      <p className="pb-street">{card.street}</p>
      <dl className="pb-facts">
        {job.window && !card.overdue && <div><dt>Promised</dt><dd>{clock(job.window[0])} – {clock(job.window[1])}</dd></div>}
        {card.overdue && <div><dt>Promised</dt><dd className="bad">{new Date(`${card.overdue}T12:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</dd></div>}
        {stop && <div><dt>Planned</dt><dd className={stop.late > 0 ? 'bad' : undefined}>{clock(stop.start)}{stop.late > 0 && !card.overdue && `, ${span(stop.late)} late`}</dd></div>}
        {!!card.parcels && card.parcels > 1 && <div><dt>Brings</dt><dd>{count(card.parcels, 'parcel')}</dd></div>}
        {card.phone && <div><dt>Phone</dt><dd><a href={`tel:${card.phone}`}><PhoneIcon /> {card.phone}</a></dd></div>}
      </dl>
      {card.note && <p className="pb-note">{card.note}</p>}
      {own && ownVan && (
        <div className="pb-own">
          <span className="pb-dot" style={{ background: vanColor(index(ownVan)).line }} />
          <span>Stop {place + 1} of {own.stops.length}, {day.vans[ownVan].name}</span>
          <button type="button" className="pb-icon" disabled={place === 0} onClick={() => onShift(-1)} aria-label="Earlier"><EarlierIcon /></button>
          <button type="button" className="pb-icon" disabled={place === own.stops.length - 1} onClick={() => onShift(1)} aria-label="Later"><LaterIcon /></button>
        </div>
      )}
      <h4>{ownVan ? 'Move to' : 'Give to'}</h4>
      <ul className="pb-moves" onPointerLeave={() => onPreview(null)}>
        {sorted.map(([v, q]) => {
          const cost = costInWords(q, day.units);
          return (
            <li key={v}>
              <button type="button" disabled={q.lacks.length > 0} onClick={() => onMove(v)} onPointerEnter={(e) => { if (e.pointerType === 'mouse') onPreview(v); }} onFocus={() => onPreview(v)}>
                <span className="pb-dot" style={{ background: vanColor(index(v)).line }} />
                <b>{day.vans[v].name}</b>
                <span className="pb-cost">{cost.bad ? <em>{cost.bad}</em> : cost.drive}</span>
                {q.best && <span className="pb-best">Best</span>}
              </button>
            </li>
          );
        })}
        {ownVan && <li><button type="button" className="pb-takeoff" onClick={() => onMove(null)}><b>Take off the plan</b></button></li>}
      </ul>
    </Panel>
  );
}

interface VanPanelProps {
  day: FullDay;
  time: VanTiming;
  onStop: (jobId: string) => void;
  onOff?: () => void;
  onClose: () => void;
}

/** One van beside the map: its day in numbers and its stops. */
export function VanPanel({ day, time, onStop, onOff, onClose }: VanPanelProps) {
  const card = day.vans[time.vanId];
  const van = day.problem.vans.find((v) => v.id === time.vanId)!;
  const color = vanColor(day.problem.vans.indexOf(van));
  const parcels = time.stops.reduce((n, s) => n + (day.stops[s.jobId].parcels ?? 0), 0);
  const room = van.capacity?.count;
  return (
    <Panel title={card.name} onClose={onClose} style={{ '--van': color.line, '--ink': color.ink } as React.CSSProperties}>
      {card.vehicle && <p className="pb-street">{card.vehicle}</p>}
      {time.stops.length > 0 && (
        <dl className="pb-facts">
          <div><dt>Out</dt><dd>{clock(time.depart)} – {clock(time.back)}</dd></div>
          <div><dt>Drives</dt><dd>{span(time.driveSeconds)}, {far(time.driveMeters, day.units)}</dd></div>
          {parcels > 0 && <div><dt>Carries</dt><dd className={room && parcels > room ? 'bad' : undefined}>{room ? `${parcels} of ${count(room, 'parcel')}` : count(parcels, 'parcel')}</dd></div>}
        </dl>
      )}
      <StopList day={day} time={time} onStop={onStop} onOff={onOff} />
    </Panel>
  );
}

/** Beside the map on a desk, from below on a phone. */
function Panel({ title, onClose, style, children }: { title: string; onClose: () => void; style?: React.CSSProperties; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  return (
    <div className="pb-panel" role="dialog" aria-label={title} tabIndex={-1} ref={box} style={style}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <button type="button" className="pb-icon pb-close" onClick={onClose} aria-label="Close"><CloseIcon /></button>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

import { useEffect } from 'react';
import type { DriverRoute, DriverStop } from '@homer-io/shared';
import { Icon } from './icons.js';
import { RouteMap } from './RouteMap.js';
import { clock, clockSpan, isToday, mapsLink, parcels, type StopEnd } from './work.js';

/** Before the first stop: what the day is, and Start. */
export function StartScreen({ route, now, onStart }: { route: DriverRoute; now: number; onStart: () => void }) {
  const count = route.stops.length;
  const load = route.stops.reduce((sum, s) => sum + s.parcels, 0);
  const today = !route.startAt || isToday(route.startAt, now) || Date.parse(route.startAt) < now;
  return (
    <>
      <div className="drv-day-map"><RouteMap route={route} calm /></div>
      <div className="drv-day">
        {!today && <p className="drv-town">{new Date(route.startAt!).toLocaleDateString([], { weekday: 'long' })}</p>}
        <h1><span className="drv-no">{count}</span> {count === 1 ? 'stop' : 'stops'}</h1>
        {route.firstAt && <p className="drv-first">First at <strong>{clock(route.firstAt)}</strong></p>}
        <p className="drv-load"><Icon name="box" />Load {parcels(load)}</p>
      </div>
      <div className="drv-foot">
        <button type="button" className={today ? 'drv-go' : 'drv-go quiet'} onClick={onStart}>Start</button>
      </div>
    </>
  );
}

/** After the last stop: how the day went, and what comes back to the shop. */
export function TallyScreen({ route, next, onNext }: { route: DriverRoute; next: DriverRoute | null; onNext: () => void }) {
  const delivered = route.stops.filter((s) => s.state === 'delivered').length;
  const back = route.stops.filter((s) => s.state === 'failed');
  return (
    <>
      <div className="drv-day tally">
        <span className="drv-seal"><Icon name="check" size={40} /></span>
        <h1><span className="drv-no">{delivered}</span> delivered</h1>
        {route.startedAt && route.endedAt && <p className="drv-first">{clockSpan(route.startedAt, route.endedAt)}</p>}
        {back.length > 0 && (
          <div className="drv-back">
            <h2>Bring back {parcels(back.reduce((sum, s) => sum + s.parcels, 0))}</h2>
            {back.map((s) => <p key={s.id}><strong>{s.street}</strong>{s.reason}</p>)}
          </div>
        )}
      </div>
      <div className="drv-foot">
        {next
          ? <button type="button" className="drv-go" onClick={onNext}>Next route, {next.stops.length} {next.stops.length === 1 ? 'stop' : 'stops'}</button>
          : route.home && <a className="drv-go quiet" href={mapsLink({ at: route.home, street: '', town: '' })} target="_blank" rel="noreferrer"><Icon name="home" />Drive back</a>}
      </div>
    </>
  );
}

const FLASH_MS = 2_800;

/** The short moment after a stop. Goes on by itself; a tap goes on at once. */
export function EndedScreen({ stop, end, open, onUndo, onDone }: {
  stop: DriverStop; end: StopEnd; open: number; onUndo?: () => void; onDone: () => void;
}) {
  useEffect(() => {
    navigator.vibrate?.(end.as === 'delivered' ? 40 : [30, 60, 30]);
    const timer = setTimeout(onDone, FLASH_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one confirmation, one timer
  }, []);
  return (
    <div className={`drv-ended ${end.as}`} role="status">
      <button type="button" className="drv-ended-tap" onClick={onDone} aria-label="Go on">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r="54" pathLength={1} />
          {end.as === 'delivered' ? <path d="M36 62l17 17 32-36" pathLength={1} /> : <path d="M60 34v32M60 84v1" pathLength={1} />}
        </svg>
        <strong>{end.as === 'delivered' ? 'Delivered' : end.reason}</strong>
        <span>{stop.name}</span>
        <span className="drv-ended-open">{open === 0 ? 'That was the last one' : open === 1 ? '1 to go' : `${open} to go`}</span>
      </button>
      {onUndo && <button type="button" className="drv-undo" onClick={onUndo}>Undo</button>}
    </div>
  );
}

export function StopList({ route, now, inHand, onPick }: { route: DriverRoute; now: number; inHand: string | null; onPick: (stop: DriverStop) => void }) {
  const open = route.stops.filter((s) => s.state === 'open');
  const ended = route.stops.filter((s) => s.state !== 'open');
  const row = (s: DriverStop) => {
    const late = s.state === 'open' && s.until && Date.parse(s.until) < now;
    return (
      <li key={s.id}>
        <button type="button" className={`drv-row ${s.state} ${s.id === inHand ? 'now' : ''}`} disabled={s.state !== 'open' || route.state !== 'running'} onClick={() => onPick(s)}>
          <span className="drv-row-no">{s.state === 'open' ? route.stops.indexOf(s) + 1 : <Icon name={s.state === 'failed' ? 'cross' : 'check'} size={18} />}</span>
          <span className="drv-row-text"><strong>{s.street}</strong><span>{s.state === 'failed' ? s.reason : s.name}</span></span>
          <span className={late ? 'drv-row-time late' : 'drv-row-time'}>{s.doneAt ? clock(s.doneAt) : s.until ? `by ${clock(s.until)}` : s.from ? `after ${clock(s.from)}` : ''}</span>
        </button>
      </li>
    );
  };
  return (
    <div className="drv-list">
      {open.length > 0 && <><h2>{open.length} to go</h2><ol>{open.map(row)}</ol></>}
      {ended.length > 0 && <><h2>{ended.length} done</h2><ol>{ended.map(row)}</ol></>}
    </div>
  );
}

import { useState, type ReactNode } from 'react';
import type { DriverRoute, DriverStop, LngLatPair } from '@homer-io/shared';
import { EndedScreen, StartScreen, StopList, TallyScreen } from './DayScreens.js';
import { Icon, type IconName } from './icons.js';
import { RouteMap } from './RouteMap.js';
import { StopSteps } from './StopSteps.js';
import { NEW_WORK, stopInHand, type StopEnd, type Work } from './work.js';
import './driver.css';

export type DriverView = 'now' | 'list' | 'map' | 'office' | 'me';

export interface DriverScreenProps {
  /** Null while there is nothing to drive; then `empty` shows. */
  route: DriverRoute | null;
  /** The route after this one, offered when this one is done. */
  next?: DriverRoute | null;
  work: Work;
  view: DriverView;
  /** The time to compare promises with. */
  now: number;
  /** Where the van is, for the map. */
  position?: LngLatPair | null;
  /** The quiet line at the top, such as "No net. 2 saved." */
  line?: ReactNode;
  empty?: ReactNode;
  /** The tabs "Office" and "Me". A tab without content is not there. */
  office?: ReactNode;
  me?: ReactNode;
  unread?: boolean;
  onWork: (work: Work) => void;
  onView: (view: DriverView) => void;
  onStart: () => void;
  onEnd: (stop: DriverStop, end: StopEnd) => void;
  onUndo?: () => void;
  onNext?: () => void;
  /** Takes a photo in place of the phone's camera. */
  takePhoto?: () => Promise<Blob>;
}

/** The driver's phone: one stop, one big button, and the list and the map one tap away. Fills the box it is in. */
export function DriverScreen(props: DriverScreenProps) {
  const { route, work, view, now, line, position, office, me, unread, onView, onWork } = props;
  const stop = route && stopInHand(route, work);
  const deep = view === 'now' && route?.state === 'running' && !work.ended && !['go', 'driving', 'here'].includes(work.step);
  const pick = (picked: DriverStop) => {
    if (picked.id !== stop?.id) onWork({ ...NEW_WORK, stopId: picked.id });
    onView('now');
  };
  const tabs: Array<[DriverView, IconName, string]> = [['now', 'go', 'Now'], ['list', 'list', 'List'], ['map', 'map', 'Map']];
  if (office) tabs.push(['office', 'office', 'Office']);
  if (me) tabs.push(['me', 'me', 'Me']);

  return (
    <div className="drv">
      <div className="drv-head">
        {route && route.state !== 'planned' && <Progress route={route} inHand={stop?.id ?? null} />}
        <div className="drv-line" role="status">{line}</div>
      </div>
      <main className="drv-main">
        {view === 'office' ? office
          : view === 'me' ? me
          : !route ? props.empty
          : view === 'list' ? <StopList route={route} now={now} inHand={route.state === 'running' ? stop?.id ?? null : null} onPick={pick} />
          : view === 'map' ? <MapScreen key={route.id} route={route} inHand={stop} position={position} onPick={pick} />
          : <Now {...props} route={route} stop={stop} />}
      </main>
      {!deep && (
        <nav className="drv-tabs">
          {tabs.map(([name, icon, label]) => (
            <button key={name} type="button" aria-current={view === name ? 'page' : undefined} onClick={() => onView(name)}>
              <Icon name={icon} />{label}
              {name === 'office' && unread && <i className="drv-dot" aria-label="New message" />}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}

function Now({ route, next = null, stop, work, now, onWork, onStart, onEnd, onUndo, onNext, takePhoto }: DriverScreenProps & { route: DriverRoute; stop: DriverStop | null }) {
  const ended = work.ended && route.stops.find((s) => s.id === work.ended?.stopId);
  if (ended && work.ended) {
    return <EndedScreen key={ended.id} stop={ended} end={work.ended.end} open={route.stops.filter((s) => s.state === 'open').length}
      onUndo={onUndo} onDone={() => onWork(NEW_WORK)} />;
  }
  if (route.state === 'planned') return <StartScreen key={route.id} route={route} now={now} onStart={onStart} />;
  if (route.state === 'done' || !stop) return <TallyScreen route={route} next={next} onNext={() => onNext?.()} />;

  const inOrder = route.stops.find((s) => s.state === 'open');
  const skipped = inOrder && inOrder.id !== stop.id;
  return (
    <div className="drv-slide" key={stop.id}>
      <StopSteps {...{ stop, work, now, onWork, onEnd, takePhoto }} place={`${route.stops.indexOf(stop) + 1} of ${route.stops.length}`}
        back={skipped ? { label: `Back to stop ${route.stops.indexOf(inOrder) + 1}`, go: () => onWork(NEW_WORK) } : undefined} />
    </div>
  );
}

function Progress({ route, inHand }: { route: DriverRoute; inHand: string | null }) {
  const done = route.stops.filter((s) => s.state !== 'open').length;
  return (
    <div className={`drv-bar ${route.stops.length > 30 ? 'many' : ''}`} role="img" aria-label={`${done} of ${route.stops.length} stops done`}>
      {route.stops.map((s) => <i key={s.id} className={s.state === 'open' && s.id === inHand ? 'now' : s.state} />)}
    </div>
  );
}

function MapScreen({ route, inHand, position, onPick }: {
  route: DriverRoute; inHand: DriverStop | null; position?: LngLatPair | null; onPick: (stop: DriverStop) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const stop = route.stops.find((s) => s.id === picked) ?? inHand;
  return (
    <div className="drv-map">
      <RouteMap route={route} inHand={stop?.id ?? null} me={position} onPick={setPicked} />
      {stop && (
        <button type="button" className="drv-map-card" disabled={stop.state !== 'open' || route.state !== 'running'} onClick={() => onPick(stop)}>
          <span className="drv-row-no">{route.stops.indexOf(stop) + 1}</span>
          <span className="drv-row-text"><strong>{stop.street}</strong><span>{stop.name}</span></span>
          {stop.state === 'open' && route.state === 'running' && <span className="drv-row-time">Go</span>}
        </button>
      )}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { Today, TodayNeed, TodayStop, TodayVan } from '@homer-io/shared';
import { decodePolyline } from '@homer-io/shared/planning';
import { Icon } from '../icons.js';
import { MapView, type HomerMapHandle, type LngLat, type MapRoute, type MapStop, type MapVan } from '../map/index.js';
import { vanColor } from '../map/van-colors.js';
import { ShopZone, first, headline, many, minutes, names, useClock } from './words.js';
import type { Seen } from './useToday.js';
import './today.css';

export interface TodayViewProps {
  today: Today;
  /** Where vans are, newer than `today`. */
  seen: Map<string, Seen>;
  onAgain: (orderId: string) => Promise<void>;
}

/** What the map shows closely: a van, or one of its stops. */
type Focus = { vanId: string | null; stopId?: string; at?: LngLat };

const near = (a: LngLat, b: LngLat) => (a[0] - b[0]) ** 2 * 0.62 + (a[1] - b[1]) ** 2;

/** Around the vans on a phone, where the list covers the map's lower edge. */
const PHONE_ROOM = { top: 40, bottom: 62, left: 34, right: 34 };
/** About 100 m. */
const AT_SHOP = 1e-6;

/** The streets still ahead of a van, and those behind it. */
function splitLine(line: LngLat[], van: LngLat): [LngLat[], LngLat[]] {
  let at = 0;
  line.forEach((p, i) => { if (near(p, van) < near(line[at], van)) at = i; });
  return [[...line.slice(0, at + 1), van], [van, ...line.slice(at + 1)]];
}

function headingOf([a, b]: LngLat[]): number | undefined {
  if (!a || !b) return undefined;
  return (Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 180) / Math.PI;
}

export function TodayView({ today, seen, onAgain }: TodayViewProps) {
  // The van is in the address, so that the phone's back button leaves it.
  const [params, setParams] = useSearchParams();
  const vanId = params.get('van');
  const [stop, setStop] = useState<Focus | null>(null);
  const focus = useMemo(() => stop ?? (vanId ? { vanId } : null), [stop, vanId]);
  const [mapOnly, setMapOnly] = useState(false);
  const [narrow] = useState(() => window.matchMedia('(max-width: 768px)').matches);
  const map = useRef<HomerMapHandle>(null);
  const colorOf = useMemo(() => new Map(today.vans.map((v) => [v.id, vanColor(v.color)])), [today.vans]);
  const lines = useMemo(() => new Map(today.vans.flatMap((v) => (v.round?.line ? [[v.id, decodePolyline(v.round.line)] as const] : []))), [today.vans]);

  const drawn = useMemo(() => {
    const routes: MapRoute[] = [];
    const stops: MapStop[] = [];
    const vans: MapVan[] = [];
    for (const van of today.vans) {
      const at = seen.get(van.id)?.at ?? van.at;
      const color = colorOf.get(van.id)!;
      const dim = !!focus && focus.vanId !== van.id;
      const ahead = van.round?.stops.filter((s) => s.state === 'open' || s.state === 'next') ?? [];
      const late = Math.max(0, ...ahead.map((s) => s.late));
      let heading = seen.get(van.id)?.heading;
      if (at && van.round && van.state === 'out') {
        const line = lines.get(van.id);
        // From where the van is seen, or the line would run ahead of it.
        const from = seen.get(van.id)?.from ?? at;
        const [behind, before] = line ? splitLine(line, from) : [[], [from, ...ahead.flatMap((s) => (s.at ? [s.at] : []))]];
        if (focus?.vanId === van.id) routes.push({ id: `${van.id}-behind`, color: color.line, coords: behind, done: true });
        routes.push({ id: van.id, color: color.line, coords: before, straight: !line, dim });
        heading ??= line && headingOf(before);
      }
      for (const s of van.round?.stops ?? []) {
        if (s.at) stops.push({ id: s.id, at: s.at, color: color.line, ink: color.ink, label: String(s.n), state: s.state, dim: dim || (!!focus?.stopId && focus.stopId !== s.id) });
      }
      const parked = van.state === 'in' && at && today.shop.at && near(at, today.shop.at) < AT_SHOP;
      if (at && !parked) vans.push({ id: van.id, at, heading, color: color.line, ink: color.ink, name: first(van.name), alert: late > 0, note: late ? `${minutes(late)} late` : undefined, dim: dim || van.state === 'off' });
    }
    // The one the map is asked for, also when it is on no round any more.
    if (focus?.at && focus.stopId && !stops.some((s) => s.id === focus.stopId)) stops.push({ id: focus.stopId, at: focus.at, state: 'failed', label: '!' });
    return { routes, stops, vans };
  }, [today.vans, today.shop.at, seen, focus, colorOf, lines]);

  // Vans that stand at the shop would cover each other, so the shop says who is there.
  const here = names(today.vans.filter((v) => v.state === 'in' && !drawn.vans.some((d) => d.id === v.id)));
  const places = useMemo(() => (today.shop.at ? [{ id: 'shop', at: today.shop.at, kind: 'depot' as const, label: here || undefined }] : []), [today.shop.at, here]);

  function show(next: Focus | null) {
    setStop(next?.stopId ? next : null);
    if (!next?.stopId) {
      if (next?.vanId !== (vanId ?? undefined)) setParams(next?.vanId ? { van: next.vanId } : {});
      window.scrollTo({ top: 0 });
    }
  }

  // Look closer when something is chosen, and again when the map changes its size.
  const look = useRef(() => {});
  useEffect(() => {
    look.current = () => {
      const van = focus && today.vans.find((v) => v.id === focus.vanId);
      const vanAt = van && (seen.get(van.id)?.at ?? van.at);
      const points = focus?.at ? [focus.at, ...(van?.state === 'out' && vanAt ? [vanAt] : [])]
        : van ? [...(vanAt ? [vanAt] : []), ...(van.round?.stops.flatMap((s) => (s.at ? [s.at] : [])) ?? [])]
          : [...drawn.vans.map((v) => v.at), ...drawn.stops.map((s) => s.at)];
      map.current?.fit(points, { animate: true, maxZoom: 15 });
    };
  });
  const view = `${vanId}|${stop?.stopId}|${mapOnly}`;
  const lookedAt = useRef(vanId ? '' : view);
  useEffect(() => {
    if (lookedAt.current === view) return;
    lookedAt.current = view;
    // The map learns its new size a frame later.
    const timer = setTimeout(() => look.current(), 60);
    return () => clearTimeout(timer);
  }, [view]);

  const out = today.vans.filter((v) => v.round);
  const free = today.vans.filter((v) => v.state === 'in');
  const chosen = focus?.vanId && !focus.stopId ? today.vans.find((v) => v.id === focus.vanId && v.round) : undefined;

  return (
    <ShopZone value={today.shop.timezone}>
    <div className="today" data-map-only={mapOnly || undefined}>
      <section className="today-map" aria-label="Map">
        <MapView ref={map} {...drawn} places={places} fitKey="day" glideMs={4200} padding={narrow ? PHONE_ROOM : 72} maxFitZoom={14.5}
          onVanClick={(id) => show({ vanId: id })}
          onStopClick={(id) => { const van = today.vans.find((v) => v.round?.stops.some((s) => s.id === id)); if (van) show({ vanId: van.id }); }}
          onMapClick={() => focus && show(null)} />
        {focus && <button type="button" className="today-all" onClick={() => show(null)}>Show all vans</button>}
        <button type="button" className="today-grow" onClick={() => setMapOnly(!mapOnly)} aria-label={mapOnly ? 'Smaller map' : 'Larger map'}>
          <Icon name={mapOnly ? 'shrink' : 'grow'} />
        </button>
      </section>

      <div className="today-list">
        {chosen ? <Round van={chosen} color={colorOf.get(chosen.id)!.line} onBack={() => show(null)} /> : (
          <>
            <header className="today-head">
              <p>{today.shop.name}, {new Date().toLocaleDateString([], { timeZone: today.shop.timezone, weekday: 'long', day: 'numeric', month: 'long' })}</p>
              <h1>{headline(today)}</h1>
            </header>

            {today.needs.length > 0 && (
              <ul className="today-needs">
                {today.needs.map((need) => (
                  <Need key={keyOf(need)} need={need} vans={today.vans} onAgain={onAgain} onShow={show}
                    chosen={!!focus?.stopId && 'stop' in need && need.stop.id === focus.stopId} />
                ))}
              </ul>
            )}

            {out.length > 0 && (
              <section className="today-part">
                <h2>On the road</h2>
                <ul className="today-vans">
                  {out.map((van) => <Van key={van.id} van={van} color={colorOf.get(van.id)!.line} onOpen={() => show({ vanId: van.id })} />)}
                </ul>
              </section>
            )}
            {free.length > 0 && <p className="today-free">{names(free)} {free.length === 1 ? 'is' : 'are'} free.</p>}

            {today.latest.length > 0 && (
              <section className="today-part">
                <h2>Delivered <b>{today.delivered}</b></h2>
                <Latest list={today.latest} />
              </section>
            )}
          </>
        )}
      </div>
    </div>
    </ShopZone>
  );
}

function Latest({ list }: { list: Today['latest'] }) {
  const clock = useClock();
  return (
    <ol className="today-latest">
      {list.filter((d) => d.ok).map((d) => (
        <li key={d.id}><time>{clock(d.at)}</time><span>{d.name}</span><span>{d.street}</span></li>
      ))}
    </ol>
  );
}

const keyOf = (need: TodayNeed) => ('stop' in need ? need.stop.id : need.kind === 'not_left' ? need.vanId : need.kind === 'no_driver' ? need.roundId : need.kind);

function Call({ name, phone }: { name: string; phone: string | null }) {
  if (!phone) return null;
  return <a className="today-call" href={`tel:${phone.replace(/[^\d+]/g, '')}`} aria-label={`Call ${name}, ${phone}`}><Icon name="phone" /></a>;
}

function Need({ need, vans, chosen, onAgain, onShow }: { need: TodayNeed; vans: TodayVan[]; chosen: boolean; onAgain: TodayViewProps['onAgain']; onShow: (f: Focus | null) => void }) {
  const [busy, setBusy] = useState(false);
  const clock = useClock();
  const van = 'vanId' in need ? vans.find((v) => v.id === need.vanId) : undefined;

  if (need.kind === 'to_plan') {
    return (
      <li className="need plan">
        <div className="need-text"><strong>{many(need.count, 'order')} to plan</strong>{need.firstUntil && <span>First one promised by {clock(need.firstUntil)}</span>}</div>
        <Link className="today-go" to="/dashboard/dispatch">Plan</Link>
      </li>
    );
  }
  if (need.kind === 'to_send') {
    return (
      <li className="need plan">
        <div className="need-text"><strong>{many(need.rounds, 'route')} ready</strong><span>{many(need.stops, 'stop')}, not sent out yet</span></div>
        <Link className="today-go" to="/dashboard/dispatch">Send out</Link>
      </li>
    );
  }
  if (need.kind === 'no_driver') {
    return (
      <li className="need">
        <Mark name="drivers" />
        <Link className="need-text" to={`/dashboard/routes/${need.roundId}`}><strong>No driver yet</strong><span>{need.name}, {many(need.stops, 'stop')}</span></Link>
        <Link className="today-soft" to={`/dashboard/routes/${need.roundId}`}>Choose</Link>
      </li>
    );
  }
  if (need.kind === 'not_left') {
    return (
      <li className="need">
        <Mark name="clock" />
        <button type="button" className="need-text" onClick={() => onShow({ vanId: need.vanId })}>
          <strong>{van ? first(van.name) : 'A van'} has not left</strong><span>Planned {minutes(need.minutes)} ago</span>
        </button>
        {van && <Call name={van.name} phone={van.phone} />}
      </li>
    );
  }

  const { stop } = need;
  const open = () => onShow({ vanId: need.vanId, stopId: stop.id, at: stop.at ?? undefined });
  return (
    <li className={`need${chosen ? ' chosen' : ''}`}>
      <Mark name={need.kind === 'late' ? 'clock' : 'door'} />
      <button type="button" className="need-text" onClick={open}>
        <strong>{stop.name}</strong>
        {need.kind === 'late'
          ? <span><em>{minutes(stop.late)} late.</em> {stop.arrives && van ? `${first(van.name)} arrives ${clock(stop.arrives)}` : stop.street}</span>
          : <span><em>{need.reason}.</em> {stop.street}</span>}
      </button>
      {need.kind === 'not_delivered' && (
        <button type="button" className="today-soft" disabled={busy} onClick={() => { setBusy(true); onAgain(stop.id).finally(() => setBusy(false)); }}>Try again</button>
      )}
      <Call name={stop.name} phone={stop.phone} />
    </li>
  );
}

const Mark = ({ name }: { name: 'clock' | 'door' | 'drivers' }) => <span className="need-mark"><Icon name={name} size={18} /></span>;

const stateOf = (s: TodayStop) => (s.state === 'open' || s.state === 'next' ? (s.late ? 'late' : s.state) : s.state);

function Van({ van, color, onOpen }: { van: TodayVan; color: string; onOpen: () => void }) {
  const stops = van.round!.stops;
  const clock = useClock();
  const next = stops.find((s) => s.state === 'next');
  const done = stops.filter((s) => s.state === 'done' || s.state === 'failed').length;
  return (
    <li>
      <button type="button" className="van" style={{ '--van': color } as React.CSSProperties} onClick={onOpen}>
        <span className="van-top"><strong>{first(van.name)}</strong><span>{van.state === 'sent' ? `Leaves soon, ${many(stops.length, 'stop')}` : `${done} of ${stops.length}`}</span></span>
        <span className="van-bar" aria-hidden="true">{stops.map((s) => <i key={s.id} data-state={stateOf(s)} />)}</span>
        {next && <span className="van-next"><span>{next.street}</span>{next.arrives && <time>{clock(next.arrives)}</time>}</span>}
      </button>
    </li>
  );
}

function Round({ van, color, onBack }: { van: TodayVan; color: string; onBack: () => void }) {
  const round = van.round!;
  const clock = useClock();
  return (
    <div className="round" style={{ '--van': color } as React.CSSProperties}>
      <header>
        <button type="button" className="round-back" onClick={onBack}><Icon name="back" />Today</button>
        <div className="round-who">
          <h1>{van.name}</h1>
          <Call name={van.name} phone={van.phone} />
        </div>
        <p>{[van.vehicle, `${round.stops.filter((s) => s.state === 'done').length} of ${round.stops.length} delivered`].filter(Boolean).join(', ')}</p>
      </header>
      <ol className="round-stops">
        {round.stops.map((s) => (
          <li key={s.id} data-state={stateOf(s)}>
            <b>{s.state === 'done' ? <Icon name="check" size={14} /> : s.state === 'failed' ? <Icon name="close" size={14} /> : s.n}</b>
            <div>
              <strong>{s.name}</strong>
              <span>{s.street}</span>
              {s.state === 'failed' && <em>Not delivered</em>}
              {s.late > 0 && <em>{minutes(s.late)} late, promised by {clock(s.promisedUntil!)}</em>}
            </div>
            <time>{s.doneAt ? clock(s.doneAt) : s.arrives ? clock(s.arrives) : ''}</time>
          </li>
        ))}
      </ol>
      <Link className="round-more" to={`/dashboard/routes/${round.id}`}>Open the route</Link>
    </div>
  );
}


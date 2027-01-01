import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { RouteSheet } from '@homer-io/shared';
import { decodePolyline } from '@homer-io/shared/planning';
import { api } from '../api/client.js';
import { ProofViewer } from '../components/driver/ProofViewer.js';
import { Icon } from '../components/icons.js';
import { LoadingSpinner } from '../components/LoadingSpinner.js';
import { MapView, type LngLat, type MapPlace, type MapRoute, type MapStop, type MapVan } from '../components/map/index.js';
import { vanColor } from '../components/map/van-colors.js';
import { MessagePanel } from '../components/MessagePanel.js';
import { far } from '../components/plan/words.js';
import { dayName, stateInWords } from '../components/routes/words.js';
import { Call } from '../components/today/Call.js';
import { PHONE_ROOM, headingOf, splitLine } from '../components/today/road.js';
import { StopRows } from '../components/today/StopRows.js';
import { ShopZone, first, many, useBetween, useClock } from '../components/today/words.js';
import { useSocket } from '../hooks/useSocket.js';
import '../components/today/today.css';
import '../components/routes/routes.css';

const REFRESH_MS = 30_000;
const NEWS = ['delivery:event', 'route:status', 'dispatch:changed', 'orders:changed'];
const GRAY = { line: '#8492A6', ink: '#0B101A' };

/** One route with its map: who drives it, what is promised, and what happened at every door. */
export function RouteDetailPage() {
  const { id } = useParams<{ id: string }>();
  const socket = useSocket();
  const [sheet, setSheet] = useState<RouteSheet | null>(null);
  const [failed, setFailed] = useState('');

  const load = useCallback(() => api.get<RouteSheet>(`/routes/${id}/sheet`).then(
    (next) => { setSheet(next); setFailed(''); },
    (err) => setFailed(err instanceof Error ? err.message : 'That did not work'),
  ), [id]);
  useEffect(() => {
    void load();
    const again = () => { if (document.visibilityState === 'visible') void load(); };
    const timer = setInterval(again, REFRESH_MS);
    for (const name of NEWS) socket?.on(name, again);
    return () => { clearInterval(timer); for (const name of NEWS) socket?.off(name, again); };
  }, [load, socket]);

  if (!sheet || sheet.route.id !== id) return failed ? <div className="days-none"><p>{failed}</p><Link className="today-go" to="/dashboard/routes">All routes</Link></div> : <LoadingSpinner />;
  return <ShopZone value={sheet.timezone}><Sheet key={id} sheet={sheet} /></ShopZone>;
}

function Sheet({ sheet }: { sheet: RouteSheet }) {
  const { route, stops, start } = sheet;
  const { driver } = route;
  const clock = useClock();
  const between = useBetween();
  const [talking, setTalking] = useState(false);
  const [proofOf, setProofOf] = useState<string | null>(null);
  const [narrow] = useState(() => window.matchMedia('(max-width: 768px)').matches);
  const color = driver ? vanColor(driver.color) : GRAY;
  const over = route.state === 'done' || route.state === 'off';
  const drawn = useMemo(() => draw(sheet, color), [sheet, color]);

  return (
    <div className="today" style={{ '--van': color.line } as React.CSSProperties}>
      <section className="today-map" aria-label="Map">
        <MapView {...drawn} fitKey={route.id} glideMs={REFRESH_MS / 8} padding={narrow ? PHONE_ROOM : 72} maxFitZoom={14.5} />
      </section>
      <div className="today-list round">
        <header>
          <Link className="round-back" to={`/dashboard/routes?day=${sheet.date}`}><Icon name="back" />{dayName(sheet.date, sheet.today)}</Link>
          <div className="round-who">
            <span className="sheet-swatch" />
            <h1>{driver?.name ?? 'No driver'}</h1>
            {driver && <Call name={driver.name} phone={driver.phone} />}
          </div>
          <p className="sheet-state">{stateInWords(route)}</p>
          <p className="sheet-facts">
            {route.vehicle && <span>{route.vehicle}</span>}
            <span>{many(route.stops, 'stop')}</span>
            {route.meters > 0 && <span>{far(route.meters, sheet.units)}</span>}
            {route.from && route.to && <span>{between(route.from, route.to)}</span>}
          </p>
          <div className="sheet-do">
            {(route.state === 'draft' || route.state === 'sent') && <Link className="today-soft" to={`/dashboard/dispatch?date=${sheet.date}`}>Change the plan</Link>}
            {driver && route.state !== 'draft' && <button type="button" className="today-soft" aria-pressed={talking} onClick={() => setTalking(!talking)}>{talking ? 'Back to the stops' : `Write to ${first(driver.name)}`}</button>}
          </div>
        </header>
        {talking ? <div className="sheet-first"><MessagePanel routeId={route.id} onClose={() => setTalking(false)} /></div> : (
          <>
            {start && route.from && <p className="sheet-end sheet-first"><span>{over || route.state === 'out' ? 'Left' : 'Leaves'} the shop</span><time>{clock(route.from)}</time></p>}
            <StopRows stops={stops} onProof={setProofOf} />
            {start && route.to && route.state !== 'off' && <p className="sheet-end"><span>Back at the shop</span><time>{clock(route.to)}</time></p>}
          </>
        )}
      </div>
      {proofOf && <ProofViewer orderId={proofOf} onClose={() => setProofOf(null)} />}
    </div>
  );
}

function draw({ route, stops, start, line, van }: RouteSheet, color: { line: string; ink: string }): { routes: MapRoute[]; stops: MapStop[]; vans: MapVan[]; places: MapPlace[] } {
  const known = stops.flatMap((s) => (s.at ? [s.at] : []));
  const whole: LngLat[] = line ? decodePolyline(line) : start ? [start, ...known, start] : known;
  const [behind, ahead] = van ? splitLine(whole, van) : [[], whole];
  return {
    routes: [
      ...(van ? [{ id: 'behind', color: color.line, coords: behind, done: true, straight: !line }] : []),
      { id: 'ahead', color: color.line, coords: ahead, straight: !line },
    ],
    stops: stops.flatMap((s) => (s.at ? [{ id: s.id, at: s.at, color: color.line, ink: color.ink, label: s.again ? '!' : String(s.n), title: s.name, state: s.state }] : [])),
    vans: van ? [{ id: 'van', at: van, heading: line ? headingOf(ahead) : undefined, color: color.line, ink: color.ink, name: route.driver ? first(route.driver.name) : undefined }] : [],
    places: start ? [{ id: 'shop', kind: 'depot', at: start }] : [],
  };
}

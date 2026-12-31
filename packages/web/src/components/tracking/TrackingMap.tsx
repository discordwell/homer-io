import { useMemo, useState } from 'react';
import type { TrackingData } from '@homer-io/shared';
import { MapView, type LngLat, type MapVan } from '../map/index.js';

type Van = { at: LngLat; exact: boolean };

/** How long the van takes to glide to a new position: about as long as until the next one arrives. */
const GLIDE_MS = 5200;
/** Space around van and house for the pin above and the name below. */
const ROOM = { top: 58, bottom: 72, left: 48, right: 48 };

/**
 * The real van on the real streets. While it stands at somebody else's door the
 * server only tells the neighborhood; then it stays where it was last seen.
 */
export function TrackingMap({ data, van, way, color, ink }: { data: TrackingData; van: Van; way: LngLat[] | null; color: string; ink: string }) {
  const { home, driver } = data;
  const seen = useLastSeen(van, home, way);

  const vans = useMemo((): MapVan[] => [{
    id: 'van', at: seen.at, heading: seen.heading, color, ink, name: seen.exact ? driver ?? undefined : 'Around here',
  }], [seen, color, ink, driver]);
  const places = useMemo(() => (home ? [{ id: 'home', kind: 'home' as const, at: home }] : []), [home]);
  const routes = useMemo(() => (way && way.length > 1 ? [{ id: 'way', color, coords: way }] : []), [way, color]);

  const frame = useFrame(seen.at, home);
  return (
    <div className="tk-map">
      <MapView vans={vans} places={places} routes={routes} controls={false} glideMs={GLIDE_MS} fitKey={frame.join()} padding={ROOM} maxFitZoom={16.5} />
    </div>
  );
}

function useLastSeen(van: Van, home: LngLat | null, way: LngLat[] | null) {
  const [seen, setSeen] = useState(() => {
    const [from, to] = way && way.length > 1 ? way : [van.at, home];
    return { ...van, heading: to ? heading(from, to) : undefined };
  });
  const moved = van.at[0] !== seen.at[0] || van.at[1] !== seen.at[1];
  // A rough position never replaces an exact one.
  if (moved && (van.exact || !seen.exact)) {
    const far = distance(seen.at, van.at) > 0.008;
    const turned = seen.exact && far ? heading(seen.at, van.at) : seen.heading;
    setSeen({ ...van, heading: turned });
  }
  return seen;
}

/**
 * The van's place when the map was last fitted. A new one is taken when the van
 * drives out of that picture or has come much closer, so the map moves seldom.
 */
function useFrame(van: LngLat, home: LngLat | null): LngLat {
  const [frame, setFrame] = useState(van);
  if (home) {
    const [x, y] = offset(home, van);
    const [fx, fy] = offset(home, frame);
    const spare = 0.12 * Math.max(Math.abs(fx), Math.abs(fy), 0.2);
    const outside = (at: number, edge: number) => at < Math.min(0, edge) - spare || at > Math.max(0, edge) + spare;
    const closer = Math.hypot(fx, fy) > 0.3 && Math.hypot(x, y) < 0.55 * Math.hypot(fx, fy);
    if (outside(x, fx) || outside(y, fy) || closer) setFrame(van);
  }
  return frame;
}

const RAD = Math.PI / 180;

/** Kilometers east and north from a to b, on a flat earth: exact enough across one town. */
function offset(a: LngLat, b: LngLat): [number, number] {
  return [(b[0] - a[0]) * Math.cos(a[1] * RAD) * 111.2, (b[1] - a[1]) * 111.2];
}

const distance = (a: LngLat, b: LngLat) => Math.hypot(...offset(a, b));

function heading(a: LngLat, b: LngLat): number {
  const [east, north] = offset(a, b);
  return (Math.atan2(east, north) / RAD + 360) % 360;
}

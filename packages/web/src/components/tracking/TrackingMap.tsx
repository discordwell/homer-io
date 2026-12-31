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

  // Closer as the van comes closer, in steps, so that the map does not creep all the time.
  const step = home ? Math.round(1.5 * Math.log2(Math.max(0.15, distance(seen.at, home)))) : 0;
  return (
    <div className="tk-map">
      <MapView vans={vans} places={places} routes={routes} controls={false} glideMs={GLIDE_MS} fitKey={String(step)} padding={ROOM} maxFitZoom={16.5} />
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

const RAD = Math.PI / 180;

/** Kilometers, flat: exact enough across one town. */
function distance(a: LngLat, b: LngLat): number {
  return Math.hypot((b[0] - a[0]) * Math.cos(a[1] * RAD), b[1] - a[1]) * 111.2;
}

function heading(a: LngLat, b: LngLat): number {
  return (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * RAD), b[1] - a[1]) / RAD + 360) % 360;
}

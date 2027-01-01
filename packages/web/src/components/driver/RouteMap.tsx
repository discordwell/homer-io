import { useMemo } from 'react';
import type { DriverRoute, LngLatPair } from '@homer-io/shared';
import { MapView, type MapPlace, type MapStop } from '../map/index.js';
import { vanColor } from '../map/van-colors.js';

/** The driver's stops, what is left of the way, and the van. */
export function RouteMap({ route, inHand = null, me = null, calm = false, onPick }: {
  route: DriverRoute; inHand?: string | null; me?: LngLatPair | null; calm?: boolean; onPick?: (id: string) => void;
}) {
  const color = vanColor(route.color);
  const stops = useMemo(() => route.stops.flatMap((s, i): MapStop[] => s.at ? [{
    id: s.id, at: s.at, label: String(i + 1), color: color.line, ink: color.ink, title: s.street,
    state: s.state === 'delivered' ? 'done' : s.state === 'failed' ? 'failed' : s.id === inHand ? 'next' : 'open',
  }] : []), [route, inHand, color]);
  const ahead = useMemo(() => {
    const open = route.stops.filter((s) => s.state === 'open' && s.at).map((s) => s.at!);
    return [{ id: 'ahead', color: color.line, coords: route.state === 'planned' && route.home ? [route.home, ...open] : open, straight: true }];
  }, [route, color]);
  const places = useMemo<MapPlace[]>(() => route.home ? [{ id: 'home', at: route.home, kind: 'depot' }] : [], [route.home]);
  const vans = useMemo(() => me ? [{ id: 'me', at: me, color: color.line, ink: color.ink }] : [], [me, color]);
  return (
    <MapView stops={stops} routes={ahead} places={places} vans={vans} fitKey={route.id} controls={!calm} interactive={!calm}
      padding={calm ? 36 : 56} onStopClick={onPick} />
  );
}

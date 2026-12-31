import { useMemo } from 'react';
import { MapView, type LngLat } from './map/index.js';
import { vanColor } from './map/van-colors.js';
import { C } from '../theme.js';

interface Stop { lat: number; lng: number; label?: string; done?: boolean; failed?: boolean }
interface RouteMapProps {
  stops?: Stop[];
  /** Street geometry; without it stops are joined by a dashed line. */
  path?: LngLat[];
  height?: number | string;
  onClick?: (lat: number, lng: number) => void;
}

export function RouteMap({ stops = [], path, height = 400, onClick }: RouteMapProps) {
  const color = vanColor(0);
  const shown = useMemo(() => {
    const next = stops.findIndex((s) => !s.done && !s.failed);
    return stops.map((s, i) => ({
      id: String(i), at: [s.lng, s.lat] as LngLat, label: String(i + 1), title: s.label,
      color: color.line, ink: color.ink,
      state: s.failed ? 'failed' as const : s.done ? 'done' as const : i === next && stops.some((x) => x.done) ? 'next' as const : 'open' as const,
    }));
  }, [stops, color]);
  const routes = useMemo(() => [{
    id: 'route', color: color.line, coords: path ?? stops.map((s) => [s.lng, s.lat] as LngLat), straight: !path,
  }], [path, stops, color]);

  return (
    <div style={{ height, borderRadius: 12, overflow: 'hidden', border: `1px solid ${C.borderStrong}` }}>
      <MapView stops={shown} routes={routes} fitKey={stops.map((s) => `${s.lat},${s.lng}`).join('|')}
        onMapClick={onClick && (([lng, lat]) => onClick(lat, lng))} />
    </div>
  );
}

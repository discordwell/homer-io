import { useMemo } from 'react';
import { MapView, type LngLat } from '../map/index.js';
import { vanColor } from '../map/van-colors.js';

interface TrackingMapProps { driverLat?: number; driverLng?: number; destLat?: number; destLng?: number }

export function TrackingMap({ driverLat, driverLng, destLat, destLng }: TrackingMapProps) {
  const vans = useMemo(() => driverLat != null && driverLng != null
    ? [{ id: 'van', at: [driverLng, driverLat] as LngLat, color: vanColor(0).line, ink: vanColor(0).ink }] : [], [driverLat, driverLng]);
  const places = useMemo(() => destLat != null && destLng != null
    ? [{ id: 'home', kind: 'home' as const, at: [destLng, destLat] as LngLat }] : [], [destLat, destLng]);
  return <div style={{ height: 300, borderRadius: 12, overflow: 'hidden' }}><MapView vans={vans} places={places} controls={false} /></div>;
}

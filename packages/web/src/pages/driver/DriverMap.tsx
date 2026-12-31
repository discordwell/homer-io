import { useEffect, useMemo } from 'react';
import { useDriverStore } from '../../stores/driver.js';
import { useGeoLocation } from '../../hooks/useGeoLocation.js';
import { MapView, type LngLat, type MapStop } from '../../components/map/index.js';
import { vanColor } from '../../components/map/van-colors.js';

export function DriverMapPage() {
  const { currentRoute, fetchCurrentRoute } = useDriverStore();
  const geo = useGeoLocation();
  const color = vanColor(0);

  useEffect(() => { if (!currentRoute) fetchCurrentRoute(); }, [currentRoute, fetchCurrentRoute]);

  const stops = useMemo<MapStop[]>(() => {
    const orders = (currentRoute?.orders ?? []).filter((o) => o.deliveryLat && o.deliveryLng);
    const next = orders.find((o) => o.status !== 'delivered' && o.status !== 'failed')?.id;
    return orders.map((o) => ({
      id: o.id, at: [Number(o.deliveryLng), Number(o.deliveryLat)], label: String(o.stopSequence ?? ''),
      color: color.line, ink: color.ink, title: o.recipientName,
      state: o.status === 'delivered' ? 'done' : o.status === 'failed' ? 'failed' : o.id === next ? 'next' : 'open',
    }));
  }, [currentRoute, color]);
  const routes = useMemo(() => [{ id: 'route', color: color.line, coords: stops.map((s) => s.at), straight: true }], [stops, color]);
  const { lat, lng } = geo;
  const vans = useMemo(() => lat != null && lng != null
    ? [{ id: 'me', at: [lng, lat] as LngLat, color: color.line, ink: color.ink, name: 'You' }] : [], [lat, lng, color]);

  return (
    <div style={{ width: '100%', height: 'calc(100dvh - 64px)' }}>
      <MapView stops={stops} routes={routes} vans={vans} fitKey={stops.map((s) => s.id).join()} />
    </div>
  );
}

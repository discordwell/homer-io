import { useMemo } from 'react';
import { MapView } from './map/index.js';
import { vanColor } from './map/van-colors.js';
import { useTrackingStore } from '../stores/tracking.js';
import { C } from '../theme.js';

export function LiveFleetMap({ height = '100%' }: { height?: string | number }) {
  const locations = useTrackingStore((s) => s.driverLocations);
  const vans = useMemo(() => [...locations.values()]
    .sort((a, b) => a.driverId.localeCompare(b.driverId))
    .map((d, i) => ({
      id: d.driverId, at: [d.lng, d.lat] as [number, number], heading: d.heading ?? undefined,
      color: vanColor(i).line, ink: vanColor(i).ink, name: d.driverName.split(' ')[0],
      dim: d.driverStatus === 'offline',
    })), [locations]);

  return (
    <div style={{ height, width: '100%', borderRadius: 12, overflow: 'hidden', border: `1px solid ${C.borderStrong}` }}>
      <MapView vans={vans} fitKey={vans.map((v) => v.id).join()} glideMs={4000} />
    </div>
  );
}

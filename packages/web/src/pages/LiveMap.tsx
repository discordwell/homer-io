import { useEffect } from 'react';
import { C, F } from '../theme.js';
import { useSocket } from '../hooks/useSocket.js';
import { useTrackingStore } from '../stores/tracking.js';
import { LiveFleetMap } from '../components/LiveFleetMap.js';
import { DeliveryEventFeed } from '../components/DeliveryEventFeed.js';

export default function LiveMap() {
  const socket = useSocket();
  const { driverLocations, fetchDriverLocations, subscribeToUpdates, unsubscribe } = useTrackingStore();

  useEffect(() => { fetchDriverLocations(); }, [fetchDriverLocations]);
  useEffect(() => {
    if (!socket) return;
    subscribeToUpdates(socket);
    return () => { unsubscribe(socket); };
  }, [socket, subscribeToUpdates, unsubscribe]);

  return (
    <div className="live-map">
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginBottom: 14 }}>
        <h1 style={{ fontFamily: F.display, fontSize: 22, margin: 0 }}>Live map</h1>
        <span style={{ color: C.dim, fontSize: 14 }}>{driverLocations.size} on the map</span>
      </div>
      <div className="live-map-content">
        <div className="live-map-pane"><LiveFleetMap /></div>
        <div className="live-map-feed"><DeliveryEventFeed /></div>
      </div>
    </div>
  );
}

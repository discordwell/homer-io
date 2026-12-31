import { useCallback, useEffect, useState } from 'react';
import type { Today } from '@homer-io/shared';
import { api } from '../../api/client.js';
import { usePollingWithBackoff } from '../../hooks/usePollingWithBackoff.js';
import { useSocket } from '../../hooks/useSocket.js';
import type { LngLat } from '../map/index.js';

/** `from` is where the van was before: on the map it is still on its way to `at`. */
export interface Seen { at: LngLat; from: LngLat; heading?: number; since: number }

/** Anything here changes what the screen says. */
const NEWS = ['delivery:event', 'route:status', 'dispatch:confirmed', 'dispatch:preview', 'orders:changed'];

/** The day as the server sees it, and where the vans are between two answers. */
export function useToday() {
  const [today, setToday] = useState<Today | null>(null);
  const [error, setError] = useState('');
  const [seen, setSeen] = useState<Map<string, Seen>>(new Map());
  const socket = useSocket();

  const load = useCallback(async () => {
    const asked = Date.now();
    try {
      setToday(await api.get<Today>('/dashboard/today'));
      setError('');
      // The answer knows every position up to when it was asked.
      setSeen((old) => new Map([...old].filter(([, s]) => s.since > asked)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No connection');
      throw err;
    }
  }, []);
  usePollingWithBackoff(load, { baseIntervalMs: 20_000 });

  useEffect(() => {
    if (!socket) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => { load().catch(() => {}); }, 300); };
    const move = (d: { driverId: string | null; lat: number; lng: number; heading: number | null }) => {
      const { driverId } = d;
      if (!driverId) return;
      setSeen((old) => {
        const at: LngLat = [d.lng, d.lat];
        const before = old.get(driverId);
        return new Map(old).set(driverId, { at, from: before?.at ?? at, heading: d.heading ?? before?.heading, since: Date.now() });
      });
    };
    for (const name of NEWS) socket.on(name, soon);
    socket.on('driver:location', move);
    return () => {
      clearTimeout(timer);
      for (const name of NEWS) socket.off(name, soon);
      socket.off('driver:location', move);
    };
  }, [socket, load]);

  return { today, seen, error, load };
}

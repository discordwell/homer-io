import { useEffect } from 'react';
import type { LngLatPair } from '@homer-io/shared';
import { api } from '../api/client.js';
import { useDriverStore } from '../stores/driver.js';

const CHECK_MS = 5_000;

/**
 * Whether a position is worth telling: every 10 seconds while the van moves,
 * every 2 minutes while it stands.
 */
export function worthTelling(told: { at: LngLatPair; time: number } | null, at: LngLatPair, now: number): boolean {
  if (!told) return true;
  const north = (at[1] - told.at[1]) * 111_320;
  const east = (at[0] - told.at[0]) * 111_320 * Math.cos(at[1] * Math.PI / 180);
  const waited = now - told.time;
  return waited >= 120_000 || (waited >= 10_000 && Math.hypot(north, east) > 30);
}

/**
 * Tells the office where the van is while a route runs, in whatever view the
 * driver has open. Only the newest position is ever sent: one that did not get
 * through is out of date by the time there is a net again.
 */
export function useDriverPosition(driving: boolean) {
  useEffect(() => {
    if (!driving || !navigator.geolocation) return;
    const { setPosition } = useDriverStore.getState();
    let newest: GeolocationCoordinates | null = null;
    let told: { at: LngLatPair; time: number } | null = null;
    let sending = false;

    async function tell() {
      if (!newest || sending) return;
      const { latitude, longitude, accuracy, heading, speed } = newest;
      const at: LngLatPair = [longitude, latitude];
      if (!worthTelling(told, at, Date.now())) return;
      sending = true;
      try {
        await api.post('/tracking/location', { lat: latitude, lng: longitude, accuracy, heading, speed }, { signal: AbortSignal.timeout(CHECK_MS * 2) });
        told = { at, time: Date.now() };
      } catch { /* the next check sends the then newest one */ }
      sending = false;
    }

    const watch = navigator.geolocation.watchPosition(
      ({ coords }) => {
        newest = coords;
        setPosition({ at: [coords.longitude, coords.latitude], time: Date.now() });
        void tell();
      },
      (err) => { if (err.code === err.PERMISSION_DENIED) setPosition(null); },
      { enableHighAccuracy: true, maximumAge: 5_000 },
    );
    const timer = setInterval(() => void tell(), CHECK_MS);
    return () => { navigator.geolocation.clearWatch(watch); clearInterval(timer); };
  }, [driving]);
}

import { useCallback, useEffect, useRef, useState } from 'react';
import type { TrackingData, TrackingWish } from '@homer-io/shared';

const API = import.meta.env.VITE_API_URL || '/api';

/** Seconds between two looks, while the page is on the screen. */
function pause({ state }: TrackingData): number {
  switch (state.is) {
    case 'on_way': case 'next': case 'arriving': return 5;
    case 'received': case 'planned': return 30;
    case 'delivered': case 'missed': case 'cancelled': return 60;
  }
}

const HIDDEN_FACTOR = 12;
const MAX_PAUSE = 60;

export type Tracking =
  | { is: 'loading' }
  | { is: 'unknown' }
  | { is: 'down' }
  | { is: 'here'; data: TrackingData; /** Server clock minus phone clock, ms. */ ahead: number; /** Set while the server cannot be reached. */ lost: boolean };

/** Keeps one delivery fresh: often while the van drives and somebody looks, seldom otherwise. */
export function useTracking(orderId: string) {
  const [tracking, setTracking] = useState<Tracking>({ is: 'loading' });
  const failures = useRef(0);
  const url = `${API}/public/track/${orderId}`;

  const show = useCallback((data: TrackingData) => {
    setTracking({ is: 'here', data, ahead: Date.parse(data.now) - Date.now(), lost: false });
  }, []);

  const [round, setRound] = useState(0);
  const retry = useCallback(() => setRound((n) => n + 1), []);

  useEffect(() => {
    let timer = 0;
    let stop: AbortController | null = null;

    const look = async () => {
      clearTimeout(timer);
      stop?.abort();
      const mine = stop = new AbortController();
      let next = 5;
      try {
        const res = await (earlyAnswer(url) ?? fetch(url, { signal: mine.signal }));
        if (res.status === 404 || res.status === 400) return setTracking({ is: 'unknown' });
        if (!res.ok) throw new Error(String(res.status));
        const data: TrackingData = await res.json();
        if (mine.signal.aborted) return;
        failures.current = 0;
        show(data);
        next = pause(data);
      } catch {
        if (mine.signal.aborted) return;
        failures.current += 1;
        next = Math.min(MAX_PAUSE, 5 * 2 ** (failures.current - 1));
        // One lost answer is nothing. Two in a row are worth a word.
        if (failures.current > 1) setTracking((t) => (t.is === 'here' ? { ...t, lost: true } : t.is === 'loading' ? { is: 'down' } : t));
      }
      timer = window.setTimeout(look, next * 1000 * (document.hidden ? HIDDEN_FACTOR : 1));
    };

    const onSight = () => { if (!document.hidden) void look(); };
    void look();
    document.addEventListener('visibilitychange', onSight);
    window.addEventListener('online', onSight);
    return () => {
      clearTimeout(timer);
      stop?.abort();
      document.removeEventListener('visibilitychange', onSight);
      window.removeEventListener('online', onSight);
    };
  }, [url, show, round]);

  const send = useCallback(async (path: string, body: unknown) => {
    const res = await fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(String(res.status));
    show(await res.json());
  }, [url, show]);

  return {
    tracking,
    retry,
    sendWish: useCallback((wish: TrackingWish) => send('/wish', wish), [send]),
    sendThanks: useCallback((text: string) => send('/thanks', { text }), [send]),
  };
}

declare global {
  interface Window { homerTracking?: { url: string; answer: Promise<Response> } }
}

/** public/theme-init.js asks the server while the scripts are still loading. Its answer is used once. */
function earlyAnswer(url: string): Promise<Response> | null {
  const early = window.homerTracking;
  if (!early || early.url !== url) return null;
  delete window.homerTracking;
  return early.answer;
}

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Day } from './day.js';

/** Real seconds the working part of the day takes at normal speed. */
const DAY_LASTS = 170;
const ORDERS_LAST = 2.2;
const PLAN_LASTS = 1.3;
const DECISION_LASTS = 11;

function rate(day: Day, t: number): number {
  const road = day.chapters.find((c) => c.id === 'road')!.t;
  if (t < day.planned) return (day.planned - day.begins) / ORDERS_LAST;
  if (t < road) return (road - day.planned) / PLAN_LASTS;
  const open = day.decisions.find((d) => t >= d.from && t < d.until);
  if (open) return (open.until - open.from) / DECISION_LASTS;
  return (day.ends - road) / DAY_LASTS;
}

/**
 * Runs the clock of the day. `onFrame` is called every frame for things that
 * must move smoothly; the returned `t` changes about eight times a second.
 */
export function usePlayback(day: Day | null, onFrame: (t: number) => void) {
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [fast, setFast] = useState(false);
  const clock = useRef(0);
  const frame = useRef(onFrame);
  useEffect(() => { frame.current = onFrame; });

  const seek = useCallback((to: number) => {
    clock.current = to;
    setT(to);
    frame.current(to);
  }, []);

  useEffect(() => {
    if (!day || !playing) return;
    let last = performance.now();
    let shown = 0;
    let id = requestAnimationFrame(function step(at) {
      const dt = Math.min(0.5, (at - last) / 1000); // a hidden tab pauses, a slow phone does not
      last = at;
      const next = Math.min(day.ends, clock.current + dt * rate(day, clock.current) * (fast ? 3 : 1));
      clock.current = next;
      frame.current(next);
      if (at - shown > 120 || next >= day.ends) { shown = at; setT(next); }
      if (next < day.ends) id = requestAnimationFrame(step);
      else setPlaying(false);
    });
    return () => cancelAnimationFrame(id);
  }, [day, playing, fast]);

  return { t, playing, setPlaying, fast, setFast, seek };
}

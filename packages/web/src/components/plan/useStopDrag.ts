import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/** Where a held stop would go: a van, the tray, or nowhere. */
export interface Held {
  jobId: string;
  by: 'pointer' | 'keys';
  over: string | typeof TRAY | null;
  /** The place in its own route, when it stays on its van and is moved by hand. */
  index?: number;
}
export const TRAY = 'tray';

const START_PX = 5;
const LONG_PRESS_MS = 220;
const EDGE_PX = 30;
/** Height of the hours above the lanes. */
const AXIS_PX = 26;

interface Options {
  /** The van a stop is on now, or null. */
  vanOf: (jobId: string) => string | null;
  /** The place in its own route for a pointer at this share of the lane's width. */
  indexAt: (jobId: string, share: number) => number;
  onDrop: (held: Held) => void;
  onTap: (jobId: string) => void;
}

/**
 * Holding a stop with mouse, pen or finger. The lanes are measured once when
 * the hold begins, so that a move of the pointer only compares numbers and
 * shifts the ghost; React draws again only when the pointer enters another lane.
 */
export function useStopDrag({ vanOf, indexAt, onDrop, onTap }: Options) {
  const [held, setHeld] = useState<Held | null>(null);
  const lanesRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const now = useRef<Held | null>(null);
  const call = useRef({ vanOf, indexAt, onDrop, onTap });
  useEffect(() => { call.current = { vanOf, indexAt, onDrop, onTap }; });

  const set = useCallback((next: Held | null) => {
    now.current = next;
    setHeld(next);
  }, []);

  // Holding a stop can open a place to drop it, which is on the page only after React drew it.
  const look = useRef<(() => void) | null>(null);
  const holdingNow = held?.by === 'pointer';
  useLayoutEffect(() => { if (holdingNow) look.current?.(); }, [holdingNow]);

  // A finger that holds a stop must not scroll the page under it.
  useEffect(() => {
    const still = (e: TouchEvent) => { if (now.current?.by === 'pointer') e.preventDefault(); };
    document.addEventListener('touchmove', still, { passive: false });
    return () => document.removeEventListener('touchmove', still);
  }, []);

  const start = useCallback((e: React.PointerEvent, jobId: string) => {
    if (e.button !== 0) return;
    const from = { x: e.clientX, y: e.clientY };
    const touch = e.pointerType === 'touch';
    const id = e.pointerId;
    let holding = false;
    let lanes: { id: string; box: DOMRect; track: DOMRect }[] = [];
    let at = from;
    let list: DOMRect | undefined;
    let frame = 0;

    const measure = () => {
      const box = lanesRef.current;
      if (!box) return;
      list = box.querySelector('[data-scroll]')?.getBoundingClientRect();
      lanes = [...box.querySelectorAll<HTMLElement>('[data-lane]')].map((el) => {
        const own = el.getBoundingClientRect();
        return { id: el.dataset.lane!, box: own, track: el.querySelector('[data-track]')?.getBoundingClientRect() ?? own };
      });
    };

    const begin = () => {
      holding = true;
      look.current = () => { measure(); place(); };
      set({ jobId, by: 'pointer', over: null });
      document.body.classList.add('pb-holding');
    };

    // Near the edge of a long list the lanes roll on by themselves.
    const roll = () => {
      frame = 0;
      const box = lanesRef.current?.querySelector<HTMLElement>('[data-scroll]');
      if (!box || !list || !holding) return;
      if (at.x < list.left || at.x > list.right || Math.min(Math.abs(at.y - list.top - AXIS_PX), Math.abs(at.y - list.bottom)) > EDGE_PX) return;
      const before = box.scrollTop;
      box.scrollTop += at.y > (list.top + list.bottom) / 2 ? 7 : -7;
      if (box.scrollTop === before) return;
      measure();
      place();
      frame = requestAnimationFrame(roll);
    };

    const place = () => {
      if (ghostRef.current) ghostRef.current.style.transform = `translate(${at.x}px, ${at.y}px)`;
      const lane = lanes.find(({ box }) => at.y >= box.top && at.y < box.bottom && at.x >= box.left && at.x <= box.right);
      const over = lane?.id ?? null;
      const own = over !== null && over === call.current.vanOf(jobId);
      const index = own ? call.current.indexAt(jobId, (at.x - lane!.track.left) / lane!.track.width) : undefined;
      if (now.current && (now.current.over !== over || now.current.index !== index)) set({ jobId, by: 'pointer', over, index });
    };

    const timer = touch ? window.setTimeout(begin, LONG_PRESS_MS) : 0;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      at = { x: ev.clientX, y: ev.clientY };
      if (holding) {
        place();
        if (!frame) frame = requestAnimationFrame(roll);
        return;
      }
      if (Math.hypot(at.x - from.x, at.y - from.y) < START_PX) return;
      if (touch) end(); // it is a scroll
      else begin();
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      const last = now.current;
      const moved = holding;
      end();
      if (moved && last) call.current.onDrop(last);
      else if (!moved && ev.type === 'pointerup') call.current.onTap(jobId);
    };
    const cancel = (ev: PointerEvent) => { if (ev.pointerId === id) end(); };
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape' && holding) { ev.stopPropagation(); end(); } };
    const end = () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      document.body.classList.remove('pb-holding');
      if (holding) set(null);
      holding = false;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
  }, [set]);

  return { held, hold: set, start, lanesRef, ghostRef };
}

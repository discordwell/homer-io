import { useMemo } from 'react';
import type { MapPlace, MapRoute, MapStop, MapVan } from '../components/map/index.js';
import { vanColor } from '../components/map/van-colors.js';
import { first, type Day } from './day.js';
import { roadAhead, type Now } from './now.js';

export function vansOf(now: Now, picked: string | null): MapVan[] {
  return now.vans.filter((v) => v.state !== 'shop' && v.state !== 'back').map((v) => {
    const noticed = v.state === 'stuck' && now.events.some((e) => e.kind === 'stuck' && e.van === v.id);
    return {
      id: v.id, at: v.at, heading: v.heading, color: vanColor(v.index).line, ink: vanColor(v.index).ink, name: first(v.name),
      alert: noticed, note: noticed ? `standing ${Math.round(v.still / 60)} min` : '', dim: picked !== null && picked !== v.id,
    };
  });
}

/** Turns a moment of the day into what the map draws. Vans move every frame, so they go through `vansOf`. */
export function useDayDrawing(day: Day, now: Now, picked: string | null): { routes: MapRoute[]; stops: MapStop[]; places: MapPlace[] } {
  const road = day.chapters.find((c) => c.id === 'road')!.t;
  // Between planning and leaving, the routes grow out of the shop.
  const drawn = Math.min(1, Math.max(0, (now.t - day.planned) / (road - day.planned)));
  const routes = useMemo(() => now.vans.map((v) => {
    const coords = roadAhead(day, now, v.index);
    return {
      id: v.id, color: vanColor(v.index).line, dim: picked !== null && picked !== v.id,
      coords: drawn < 1 ? coords.slice(0, Math.ceil(coords.length * drawn)) : coords,
    };
  }), [day, now, drawn, picked]);
  const stops = useMemo(() => [...now.orders.values()].map((o): MapStop => {
    const van = now.vans.find((v) => v.id === o.van);
    const color = van && vanColor(van.index);
    const state = { open: 'waiting', planned: 'open', next: 'next', door: 'next', delivered: 'done', neighbor: 'done', nobody: 'failed' } as const;
    return {
      id: o.order.id, at: o.order.at, color: color?.line, ink: color?.ink, label: o.seq ? String(o.seq) : '', state: state[o.state],
      dim: picked !== null && o.van !== picked,
    };
  }), [now, picked]);
  const places = useMemo<MapPlace[]>(() => [{ id: 'shop', kind: 'depot', at: day.data.at, label: day.data.name }], [day.data]);
  return { routes, stops, places };
}

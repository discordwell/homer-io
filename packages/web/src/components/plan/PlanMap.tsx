import { useEffect, useMemo, useRef } from 'react';
import { decodePolyline, type Plan, type VanTiming } from '@homer-io/shared/planning';
import { MapView, type HomerMapHandle, type LngLat, type MapPlace, type MapRoute, type MapStop } from '../map/index.js';
import { vanColor } from '../map/van-colors.js';
import { timesOf, type FullDay } from './board.js';

interface PlanMapProps {
  day: FullDay;
  /** The plan to draw, with the held stop where it would go. */
  shown: Plan;
  times: VanTiming[];
  /** The stop in hand or looked at. */
  active: string | null;
  /** While somebody searches: the stops that fit. */
  found: Set<string> | null;
  focusVan: string | null;
  /** Bring this van's stops into view. */
  zoomVan?: string | null;
  /** The stop in the panel over the map, which is not to cover it. */
  selected: string | null;
  onStop: (jobId: string) => void;
}

/** The plan on the map. Routes that a move would change are drawn as straight dashes, the others step back. */
export function PlanMap({ day, shown, times, active, found, focusVan, zoomVan, selected, onStop }: PlanMapProps) {
  const streets = useMemo(() => Object.fromEntries(Object.entries(day.geometry).map(([v, line]): [string, LngLat[]] => [v, typeof line === 'string' ? decodePolyline(line) : line])), [day.geometry]);
  const changes = shown !== day.plan;
  const activeVan = active ? Object.keys(day.plan.routes).find((v) => day.plan.routes[v].includes(active)) : undefined;
  const strong = changes || found ? null : focusVan ?? activeVan;
  const quiet = changes || !!strong || !!found;
  const line = (ids: string[]): LngLat[] => [day.start.at, ...ids.map((id) => day.stops[id].at), day.start.at];

  // What stays while a stop is held. It does not depend on where the stop is held.
  const routes = useMemo(() => day.problem.vans.flatMap((v): MapRoute[] => {
    const ids = day.plan.routes[v.id] ?? [];
    if (!ids.length) return [];
    return [{ id: v.id, color: vanColor(day.vans[v.id].color).line, coords: streets[v.id] ?? line(ids), straight: !streets[v.id], dim: quiet && v.id !== strong }];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `line` reads only the day
  }), [day, streets, quiet, strong]);
  const stops = useMemo(() => [
    ...day.plan.left.map((id): MapStop => ({ id, at: day.stops[id].at, state: 'waiting', dim: found ? !found.has(id) : quiet && id !== active })),
    ...timesOf(day.problem, day.plan).flatMap((t) => stopsOf(day, t, active, quiet && t.vanId !== strong)
      .map((s) => (found ? { ...s, dim: !found.has(s.id) } : s))),
  ], [day, active, quiet, strong, found]);

  // The routes the move would change, as they would be.
  const preview = useMemo(() => {
    if (!changes) return undefined;
    const changed = times.flatMap((t) => (t.stops.map((s) => s.jobId).join() === (day.plan.routes[t.vanId] ?? []).join() ? [] : [t]));
    return {
      routes: changed.filter((t) => t.stops.length).map((t): MapRoute => ({ id: t.vanId, color: vanColor(day.vans[t.vanId].color).line, coords: line(t.stops.map((s) => s.jobId)), straight: true })),
      stops: changed.flatMap((t) => stopsOf(day, t, active, false)),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `line` reads only the day
  }, [changes, day, times, active]);

  const places = useMemo((): MapPlace[] => [{ id: 'start', kind: 'depot', at: day.start.at, label: day.start.guessed ? undefined : day.start.label }], [day.start]);

  const map = useRef<HomerMapHandle>(null);
  useEffect(() => {
    if (!zoomVan) return;
    const points = (day.plan.routes[zoomVan] ?? []).map((id): LngLat => day.stops[id].at);
    if (points.length) map.current?.fit([day.start.at, ...points], { animate: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when another van is opened, not with every change of the plan
  }, [zoomVan]);

  useEffect(() => {
    const at = selected && day.stops[selected]?.at;
    if (at) map.current?.uncover(at, document.querySelector<HTMLElement>('.pb-panel')?.offsetWidth ?? 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when another stop is opened
  }, [selected]);

  return <MapView ref={map} routes={routes} stops={stops} preview={preview} places={places} fitKey={`${day.date} ${Object.values(day.plan.routes).some((r) => r.length)}`} padding={30} onStopClick={onStop} />;
}

function stopsOf(day: FullDay, time: VanTiming, active: string | null, dim: boolean): MapStop[] {
  const color = vanColor(day.vans[time.vanId].color);
  return time.stops.map((s, n) => ({
    id: s.jobId, at: day.stops[s.jobId].at, label: String(n + 1),
    color: s.late > 0 ? '#EF4444' : color.line, ink: s.late > 0 ? '#FFFFFF' : color.ink,
    state: s.jobId === active ? 'next' : 'open', dim: dim && s.jobId !== active,
  }));
}

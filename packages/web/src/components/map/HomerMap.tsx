import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import maplibregl, { type GeoJSONSource, type Map as GlMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './map.css';
import { useThemeStore } from '../../stores/theme.js';
import { basemapStyle } from './basemap-style.js';
import { OVERLAYS, overlayLayers } from './overlay-style.js';
import { VanMarker, placeElement } from './markers.js';
import type { LngLat, MapPlace, MapRoute, MapStop, MapVan } from './types.js';

export interface HomerMapHandle {
  /** Moves vans without a React render, for frame-by-frame animation. */
  moveVans: (vans: MapVan[]) => void;
  fit: (points: LngLat[], opts?: { maxZoom?: number; animate?: boolean }) => void;
  /** Moves the map just so far that a place is not under something that covers this much of its left side. */
  uncover: (at: LngLat, left: number) => void;
}

export interface HomerMapProps {
  routes?: MapRoute[];
  stops?: MapStop[];
  vans?: MapVan[];
  places?: MapPlace[];
  /** Drawn above the rest. Changing it is cheap, however much the rest holds. */
  preview?: { routes: MapRoute[]; stops: MapStop[] };
  /** Where to look when there is nothing to fit to. */
  center?: LngLat;
  zoom?: number;
  /** The view fits all content once, and again whenever this key changes. */
  fitKey?: string;
  /** Fit to these points instead of to all content. */
  fitTo?: LngLat[];
  padding?: number | { top: number; bottom: number; left: number; right: number };
  maxFitZoom?: number;
  /** How long a van takes to glide to a new position. */
  glideMs?: number;
  interactive?: boolean;
  controls?: boolean;
  className?: string;
  onStopClick?: (id: string) => void;
  onVanClick?: (id: string) => void;
  onMapClick?: (at: LngLat) => void;
  ref?: Ref<HomerMapHandle>;
}

const US: LngLat = [-96, 38.5];
const NONE: never[] = [];
/** No `vans` prop: whoever holds the ref moves them. */
const NO_VANS: MapVan[] = [];

export default function HomerMap({
  routes = NONE, stops = NONE, vans = NO_VANS, places = NONE, preview,
  center, zoom = 12, fitKey = '', fitTo, padding = 56, maxFitZoom = 15, glideMs = 900,
  interactive = true, controls = true, className = '',
  onStopClick, onVanClick, onMapClick, ref,
}: HomerMapProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<GlMap | null>(null);
  const vanMarkers = useRef(new Map<string, VanMarker>());
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const theme = useThemeStore((s) => s.resolved);

  const fitted = useRef<string | null>(null);
  const inView = useRef<{ points: Parameters<HomerMapHandle['fit']>[0]; opts: Parameters<HomerMapHandle['fit']>[1] } | null>(null);
  const latest = useRef({ routes, stops, preview, onStopClick, onVanClick, onMapClick, padding, maxFitZoom });
  useEffect(() => {
    latest.current = { routes, stops, preview, onStopClick, onVanClick, onMapClick, padding, maxFitZoom };
  });

  const fit: HomerMapHandle['fit'] = (points, opts = {}) => {
    const map = mapRef.current;
    if (!map || points.length === 0) return;
    inView.current = { points, opts };
    const bounds = points.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(points[0], points[0]));
    const box = map.getContainer().getBoundingClientRect();
    const wanted = latest.current.padding;
    const small = Math.min(box.width, box.height) / 5;
    map.fitBounds(bounds, {
      padding: typeof wanted === 'number' ? Math.min(wanted, small) : wanted,
      maxZoom: opts.maxZoom ?? latest.current.maxFitZoom,
      duration: opts.animate ? 700 : 0,
    });
  };

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    let map: GlMap;
    try {
      map = new maplibregl.Map({
        container: box,
        style: basemapStyle(useThemeStore.getState().resolved),
        center: center ?? US,
        zoom: center ? zoom : 3.4,
        interactive,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        fadeDuration: 120,
      });
    } catch {
      queueMicrotask(() => setFailed(true));
      return;
    }
    mapRef.current = map;
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.AttributionControl({}), 'bottom-right');
    if (controls && interactive) {
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    }

    // On a small map the credits begin open and cover it. Their button stays.
    const closeCredits = () => {
      const credits = box.querySelector('.maplibregl-compact-show');
      if (!credits) return;
      credits.classList.remove('maplibregl-compact-show');
      map.off('sourcedata', closeCredits);
    };
    map.on('sourcedata', closeCredits);

    // setStyle drops our sources, so they are added after every style load.
    map.on('style.load', () => {
      for (const name of OVERLAYS) {
        for (const id of [`${name}-routes`, `${name}-stops`]) {
          map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        }
        for (const layer of overlayLayers(useThemeStore.getState().resolved, name)) map.addLayer(layer);
      }
      drawRoutes(map, latest.current.routes);
      drawStops(map, latest.current.stops);
      drawPreview(map, latest.current.preview);
      setReady(true);
    });

    map.on('click', (e) => {
      const r = 8;
      const hit = map.getLayer('hm-stop') && map.queryRenderedFeatures(
        [[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers: ['hm-stop'] })[0];
      if (hit) latest.current.onStopClick?.(String(hit.properties.id));
      else latest.current.onMapClick?.([e.lngLat.lng, e.lngLat.lat]);
    });
    map.on('mousemove', 'hm-stop', () => { if (latest.current.onStopClick) map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'hm-stop', () => { map.getCanvas().style.cursor = ''; });

    // What was fitted stays in view when the map gets another size, until somebody moves it by hand.
    let width = box.clientWidth;
    map.on('movestart', (e) => { if (e.originalEvent) inView.current = null; });
    map.on('resize', () => {
      if (Math.abs(box.clientWidth - width) < 80) return;
      width = box.clientWidth;
      if (inView.current) fit(inView.current.points, { ...inView.current.opts, animate: true });
    });

    const markers = vanMarkers.current;
    return () => {
      markers.forEach((m) => m.remove());
      markers.clear();
      map.remove();
      mapRef.current = null;
      fitted.current = null;
      setReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the map is built once; later changes are applied below
  }, []);

  const drawnTheme = useRef(theme);
  useEffect(() => {
    if (drawnTheme.current === theme) return;
    drawnTheme.current = theme;
    mapRef.current?.setStyle(basemapStyle(theme), { diff: false });
  }, [theme]);

  useEffect(() => { if (ready && mapRef.current) drawRoutes(mapRef.current, routes); }, [routes, ready]);
  useEffect(() => { if (ready && mapRef.current) drawStops(mapRef.current, stops); }, [stops, ready]);
  useEffect(() => { if (ready && mapRef.current) drawPreview(mapRef.current, preview); }, [preview, ready]);

  const moveVans = (next: MapVan[], glide: number) => {
    const map = mapRef.current;
    if (!map) return;
    const seen = new Set<string>();
    for (const van of next) {
      seen.add(van.id);
      let marker = vanMarkers.current.get(van.id);
      if (!marker) {
        marker = new VanMarker(map, van, () => latest.current.onVanClick?.(van.id));
        vanMarkers.current.set(van.id, marker);
      }
      marker.update(van, glide);
    }
    vanMarkers.current.forEach((marker, id) => {
      if (seen.has(id)) return;
      marker.remove();
      vanMarkers.current.delete(id);
    });
  };
  useEffect(() => { if (vans !== NO_VANS) moveVans(vans, glideMs); }, [vans, glideMs]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const markers = places.map((p) =>
      new maplibregl.Marker({ element: placeElement(p), anchor: p.kind === 'home' ? 'bottom' : 'center' }).setLngLat(p.at).addTo(map));
    return () => markers.forEach((m) => m.remove());
  }, [places]);

  useEffect(() => {
    if (fitted.current === fitKey) return;
    const points = fitTo ?? [
      ...stops.map((s) => s.at), ...vans.map((v) => v.at), ...places.map((p) => p.at), ...routes.flatMap((r) => r.coords),
    ];
    if (points.length === 0) return;
    fit(points, { animate: fitted.current !== null });
    fitted.current = fitKey;
  }, [fitKey, fitTo, stops, vans, places, routes]);

  const uncover: HomerMapHandle['uncover'] = (at, left) => {
    const map = mapRef.current;
    const hidden = map ? left + 40 - map.project(at).x : 0;
    if (hidden > 0) map!.panBy([-hidden, 0]);
  };

  useImperativeHandle(ref, () => ({ moveVans: (v) => moveVans(v, 0), fit, uncover }));

  return (
    <div className={`hm ${className}`} data-ready={ready || undefined}>
      <div ref={boxRef} className="hm-canvas" />
      {failed && <div className="hm-failed">This browser cannot draw the map.</div>}
    </div>
  );
}

function drawPreview(map: GlMap, preview: HomerMapProps['preview']) {
  drawRoutes(map, preview?.routes ?? [], 'hm-preview');
  drawStops(map, preview?.stops ?? [], 'hm-preview');
}

function drawRoutes(map: GlMap, routes: MapRoute[], name = 'hm') {
  (map.getSource(`${name}-routes`) as GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features: routes.filter((r) => r.coords.length > 1).map((r) => ({
      type: 'Feature',
      properties: { color: r.color, done: !!r.done, straight: !!r.straight, dim: !!r.dim },
      geometry: { type: 'LineString', coordinates: r.coords },
    })),
  });
}

function drawStops(map: GlMap, stops: MapStop[], name = 'hm') {
  const dark = useThemeStore.getState().resolved === 'dark';
  (map.getSource(`${name}-stops`) as GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features: stops.map((s) => ({
      type: 'Feature',
      properties: {
        id: s.id, state: s.state, label: s.label ?? '', dim: !!s.dim,
        color: s.color ?? '#94A3B8',
        ink: s.state === 'waiting' ? (dark ? '#0B101A' : '#FFFFFF') : s.ink ?? '#0B101A',
      },
      geometry: { type: 'Point', coordinates: s.at },
    })),
  });
}

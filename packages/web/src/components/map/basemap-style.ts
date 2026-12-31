import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';
import type { ResolvedTheme } from '../../stores/theme.js';

/**
 * Homer's basemap: our own paint over OpenFreeMap's vector tiles.
 * OpenFreeMap needs no key and has no quota. To host the tiles ourselves,
 * point TILES at another OpenMapTiles-schema source; nothing else changes.
 */
const TILES = 'https://tiles.openfreemap.org/planet';
const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
const FONT = ['Noto Sans Regular'];
const FONT_BOLD = ['Noto Sans Bold'];

interface BasemapPaint {
  land: string;
  park: string;
  sand: string;
  water: string;
  building: string;
  runway: string;
  rail: string;
  road: string;
  roadMain: string;
  highway: string;
  casing: string;
  street: string;
  place: string;
  halo: string;
}

const PAINT: Record<ResolvedTheme, BasemapPaint> = {
  dark: {
    land: '#0E1420',
    park: '#10201D',
    sand: '#15191F',
    water: '#081A2B',
    building: '#141C2A',
    runway: '#1A2333',
    rail: '#1C2535',
    road: '#1F2A3C',
    roadMain: '#2A374D',
    highway: '#38475F',
    casing: '#0B101A',
    street: '#7C8BA1',
    place: '#A9B6C9',
    halo: '#0B101A',
  },
  light: {
    land: '#F4F2EC',
    park: '#DCE9D3',
    sand: '#F0EAD8',
    water: '#BFD9E6',
    building: '#E9E5DB',
    runway: '#E6E3DC',
    rail: '#D8D4CA',
    road: '#FFFFFF',
    roadMain: '#FFFFFF',
    highway: '#FBE3B4',
    casing: '#DAD5C8',
    street: '#6E6A60',
    place: '#4A4740',
    halo: '#F9F7F2',
  },
};

const byZoom = (...stops: number[]): ExpressionSpecification =>
  ['interpolate', ['exponential', 1.5], ['zoom'], ...stops] as unknown as ExpressionSpecification;

const MINOR = ['minor', 'service', 'track'];
const MAIN = ['tertiary', 'secondary', 'primary'];
const HIGHWAY = ['trunk', 'motorway'];

function road(
  id: string,
  classes: string[],
  color: string,
  width: ExpressionSpecification,
  minzoom = 0,
): LayerSpecification {
  return {
    id,
    type: 'line',
    source: 'omt',
    'source-layer': 'transportation',
    minzoom,
    filter: ['all', ['in', ['get', 'class'], ['literal', classes]], ['!=', ['get', 'brunnel'], 'tunnel']],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': width },
  };
}

export function basemapStyle(theme: ResolvedTheme): StyleSpecification {
  const p = PAINT[theme];
  const fill = (id: string, layer: string, color: string, filter?: ExpressionSpecification, minzoom = 0): LayerSpecification => ({
    id,
    type: 'fill',
    source: 'omt',
    'source-layer': layer,
    minzoom,
    ...(filter ? { filter } : {}),
    paint: { 'fill-color': color, 'fill-antialias': layer !== 'building' },
  });

  return {
    version: 8,
    glyphs: GLYPHS,
    sources: { omt: { type: 'vector', url: TILES } },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': p.land } },
      fill('sand', 'landcover', p.sand, ['==', ['get', 'class'], 'sand']),
      fill('green', 'landcover', p.park, ['in', ['get', 'class'], ['literal', ['wood', 'grass', 'wetland']]]),
      fill('park', 'park', p.park),
      fill('pitch', 'landuse', p.park, ['in', ['get', 'class'], ['literal', ['cemetery', 'pitch', 'stadium']]]),
      fill('water', 'water', p.water, ['!=', ['get', 'brunnel'], 'tunnel']),
      { id: 'waterway', type: 'line', source: 'omt', 'source-layer': 'waterway', minzoom: 11, paint: { 'line-color': p.water, 'line-width': 1.2 } },
      fill('building', 'building', p.building, undefined, 14),
      { id: 'runway', type: 'line', source: 'omt', 'source-layer': 'aeroway', minzoom: 10, paint: { 'line-color': p.runway, 'line-width': byZoom(10, 1, 14, 14) } },
      { id: 'rail', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 12, filter: ['in', ['get', 'class'], ['literal', ['rail', 'transit']]], paint: { 'line-color': p.rail, 'line-width': 1 } },
      road('minor-casing', MINOR, p.casing, byZoom(13, 1.4, 16, 9, 19, 34), 13),
      road('main-casing', MAIN, p.casing, byZoom(10, 0.8, 13, 4, 16, 14, 19, 44), 10),
      road('highway-casing', HIGHWAY, p.casing, byZoom(7, 1.5, 11, 4.5, 16, 19, 19, 48), 7),
      road('minor', MINOR, p.road, byZoom(12, 0.5, 13, 0.9, 16, 7, 19, 30), 12),
      road('main', MAIN, p.roadMain, byZoom(9, 0.5, 13, 2.6, 16, 11.5, 19, 40), 9),
      road('highway', HIGHWAY, p.highway, byZoom(6, 0.8, 11, 3, 16, 16, 19, 44), 6),
      {
        id: 'street-name',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'transportation_name',
        minzoom: 13,
        filter: ['!', ['in', ['get', 'class'], ['literal', ['service', 'track', 'path', 'ferry', 'rail', 'transit']]]],
        layout: {
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': FONT,
          'text-size': byZoom(13, 10, 17, 13.5),
          'text-padding': 8,
        },
        paint: { 'text-color': p.street, 'text-halo-color': p.halo, 'text-halo-width': 1.4 },
      },
      {
        id: 'neighbourhood',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'place',
        minzoom: 11,
        maxzoom: 15,
        filter: ['in', ['get', 'class'], ['literal', ['suburb', 'quarter', 'neighbourhood', 'village', 'hamlet']]],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': FONT,
          'text-size': byZoom(11, 10, 14, 13),
          'text-max-width': 7,
          'text-padding': 14,
        },
        paint: { 'text-color': p.street, 'text-halo-color': p.halo, 'text-halo-width': 1.6 },
      },
      {
        id: 'city',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'place',
        maxzoom: 12.5,
        filter: ['in', ['get', 'class'], ['literal', ['city', 'town']]],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': FONT_BOLD,
          'text-size': byZoom(6, 11, 12, 17),
          'text-max-width': 8,
        },
        paint: { 'text-color': p.place, 'text-halo-color': p.halo, 'text-halo-width': 1.6 },
      },
    ],
  };
}

import type { LayerSpecification } from 'maplibre-gl';
import type { ResolvedTheme } from '../../stores/theme.js';

/** Content that stays, and above it content that changes many times a second, so that only little is drawn anew. */
export const OVERLAYS = ['hm', 'hm-preview'] as const;

const TONE: Record<ResolvedTheme, { ring: string; waiting: string; done: string; failed: string; halo: string }> = {
  dark: { ring: '#0B101A', waiting: '#E7ECF4', done: '#34445C', failed: '#EF4444', halo: '#0B101A' },
  light: { ring: '#FFFFFF', waiting: '#334155', done: '#A9B4C2', failed: '#DC2626', halo: '#FFFFFF' },
};

/** Routes and stops, drawn by the GL renderer so that 300 stops stay smooth. */
export function overlayLayers(theme: ResolvedTheme, name: (typeof OVERLAYS)[number]): LayerSpecification[] {
  const t = TONE[theme];
  const opacity = ['case', ['get', 'dim'], 0.18, ['get', 'done'], 0.35, 0.95] as unknown as number;
  return [
    {
      id: `${name}-route-halo`, type: 'line', source: `${name}-routes`, filter: ['!', ['get', 'straight']],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': t.halo, 'line-width': 7, 'line-opacity': ['case', ['get', 'dim'], 0, 0.55] },
    },
    {
      id: `${name}-route`, type: 'line', source: `${name}-routes`, filter: ['!', ['get', 'straight']],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.4, 15, 4.5], 'line-opacity': opacity },
    },
    {
      id: `${name}-route-straight`, type: 'line', source: `${name}-routes`, filter: ['get', 'straight'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': 2.4, 'line-dasharray': [0.4, 2], 'line-opacity': opacity },
    },
    {
      id: `${name}-stop`, type: 'circle', source: `${name}-stops`,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'],
          10, ['match', ['get', 'state'], 'next', 6, 'done', 3, 4.5],
          13, ['match', ['get', 'state'], 'next', 11, 'done', 5, 9],
          16, ['match', ['get', 'state'], 'next', 14, 'done', 8, 12]],
        'circle-color': ['match', ['get', 'state'],
          'waiting', t.waiting, 'failed', t.failed, 'done', t.done, ['get', 'color']],
        'circle-stroke-color': ['case', ['==', ['get', 'state'], 'next'], '#FFFFFF', t.ring],
        'circle-stroke-width': ['match', ['get', 'state'], 'next', 2.5, 1.6],
        'circle-opacity': ['case', ['get', 'dim'], 0.25, 1],
        'circle-stroke-opacity': ['case', ['get', 'dim'], 0.25, 1],
      },
    },
    {
      id: `${name}-stop-label`, type: 'symbol', source: `${name}-stops`, minzoom: 11.6,
      filter: ['!=', ['get', 'state'], 'done'],
      layout: {
        'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 11.6, 9, 13, 11, 16, 13],
        'text-allow-overlap': true, 'text-ignore-placement': true,
      },
      paint: { 'text-color': ['match', ['get', 'state'], 'failed', '#FFFFFF', ['get', 'ink']], 'text-opacity': ['case', ['get', 'dim'], 0.25, 1] },
    },
  ];
}

import maplibregl, { type Map as GlMap, type Marker } from 'maplibre-gl';
import type { LngLat, MapPlace, MapVan } from './types.js';

const VAN_SVG = `
<svg viewBox="0 0 26 46" width="26" height="46" aria-hidden="true">
  <rect x="2" y="2" width="22" height="42" rx="6" fill="currentColor" stroke="#fff" stroke-width="2"/>
  <path d="M5.5 13.5c0-4 2.6-6 7.5-6s7.5 2 7.5 6v2.2c-4.6-1.5-10.4-1.5-15 0z" fill="#0B101A" opacity=".82"/>
  <rect x="5.5" y="20" width="15" height="19" rx="2.5" fill="#fff" opacity=".22"/>
  <rect x="4.5" y="3.8" width="4" height="2" rx="1" fill="#FFF6D6"/><rect x="17.5" y="3.8" width="4" height="2" rx="1" fill="#FFF6D6"/>
</svg>`;

/** A van seen from above. Glides to its new place and turns the short way round. */
export class VanMarker {
  private marker: Marker;
  private body: HTMLElement;
  private tag: HTMLElement;
  private name: HTMLElement;
  private note: HTMLElement;
  private at: LngLat;
  private turn = 0;
  private frame = 0;

  constructor(map: GlMap, van: MapVan, onClick: () => void) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'hm-van';
    el.dataset.van = van.id;
    el.innerHTML = `<span class="hm-van-ring"></span><span class="hm-van-body">${VAN_SVG}</span><span class="hm-van-tag"><b></b><i></i></span>`;
    el.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    this.body = el.querySelector('.hm-van-body')!;
    this.tag = el.querySelector('.hm-van-tag')!;
    this.name = el.querySelector('b')!;
    this.note = el.querySelector('i')!;
    this.at = van.at;
    this.marker = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(van.at).addTo(map);
  }

  update(van: MapVan, glideMs: number) {
    const el = this.marker.getElement();
    el.style.setProperty('--van', van.color);
    el.style.setProperty('--van-ink', van.ink ?? '#0B101A');
    el.classList.toggle('alert', !!van.alert);
    el.classList.toggle('dim', !!van.dim);
    el.setAttribute('aria-label', [van.name ?? 'Van', van.note].filter(Boolean).join(', '));
    this.tag.hidden = !van.name;
    if (this.name.textContent !== (van.name ?? '')) this.name.textContent = van.name ?? '';
    if (this.note.textContent !== (van.note ?? '')) this.note.textContent = van.note ?? '';
    if (van.heading !== undefined) {
      this.turn += ((van.heading - this.turn) % 360 + 540) % 360 - 180;
      this.body.style.transform = `rotate(${this.turn}deg)`;
    }
    this.glide(van.at, glideMs);
  }

  private glide(to: LngLat, ms: number) {
    cancelAnimationFrame(this.frame);
    const from = this.at;
    const far = Math.abs(from[0] - to[0]) + Math.abs(from[1] - to[1]) > 0.05;
    if (ms <= 0 || far) {
      this.place(to);
      return;
    }
    const start = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / ms);
      this.place([from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k]);
      if (k < 1) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  private place(at: LngLat) {
    this.at = at;
    this.marker.setLngLat(at);
  }

  remove() {
    cancelAnimationFrame(this.frame);
    this.marker.remove();
  }
}

const PLACE_SVG: Record<MapPlace['kind'], string> = {
  depot: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M4 10v9h16v-9M3 10l1.5-5h15L21 10a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0zM10 19v-5h4v5"/></svg>',
  home: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M4 11.5 12 4.5l8 7M6 10v9h12v-9"/></svg>',
};

export function placeElement(place: MapPlace): HTMLElement {
  const el = document.createElement('div');
  el.className = `hm-place ${place.kind}`;
  el.innerHTML = `<span class="hm-place-dot">${PLACE_SVG[place.kind]}</span><span class="hm-place-name"></span>`;
  const name = el.querySelector<HTMLElement>('.hm-place-name')!;
  name.textContent = place.label ?? '';
  name.hidden = !place.label;
  return el;
}

import type { ShopKind } from './day-data.js';

/** The "photo" the driver took, drawn: a door, a mat, and what stands on it. */
const THING: Record<ShopKind, string> = {
  flowers: `<path d="M196 226l-16-66h66l-16 66z" fill="#E9D9BE"/><path d="M180 160h66l-4 16h-58z" fill="#D8C39E"/>
    <g fill="#3F7A53"><path d="M206 160c-14-22-30-26-38-22 6 14 20 24 38 22zM220 160c14-24 32-28 40-22-8 14-22 24-40 22zM210 160c-6-28 0-44 4-48 6 8 8 28 4 48z"/></g>
    <g fill="#E4668F"><circle cx="186" cy="126" r="15"/><circle cx="240" cy="124" r="16"/></g><g fill="#F6B23C"><circle cx="213" cy="106" r="17"/></g><g fill="#F7E3EA"><circle cx="204" cy="138" r="12"/><circle cx="226" cy="142" r="11"/></g>
    <g fill="#B53F69"><circle cx="186" cy="126" r="5"/><circle cx="240" cy="124" r="5"/></g><circle cx="213" cy="106" r="6" fill="#B36B10"/>`,
  furniture: `<path d="M150 172h126v34H150z" fill="#3E7A60"/><path d="M160 134h106a8 8 0 0 1 8 8v34H152v-34a8 8 0 0 1 8-8z" fill="#4C9074"/><path d="M140 160a12 12 0 0 1 24 0v44h-24zM262 160a12 12 0 0 1 24 0v44h-24z" fill="#356A53"/><path d="M148 206h8v16h-8zM270 206h8v16h-8z" fill="#5B4127"/><path d="M213 138v36" stroke="#356A53" stroke-width="3"/>`,
  pharmacy: `<path d="M172 158h84v66h-84z" fill="#D9A867"/><path d="M172 158h84v14h-84z" fill="#C69252"/><path d="M206 158h16v66h-16z" fill="#EAD3A8"/><path d="M182 192h18v22h-18z" fill="#fff"/><path d="M185 198h12M185 203h12M185 208h7" stroke="#9AA3AD" stroke-width="2"/>`,
};

const cache = new Map<ShopKind, string>();
export function doorstep(kind: ShopKind): string {
  let url = cache.get(kind);
  if (!url) {
    const door = { flowers: '#2F5D73', furniture: '#8A3B2E', pharmacy: '#3D6B4A' }[kind];
    url = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 280"><path fill="#D9CFC0" d="M0 0h420v280H0z"/><path d="M0 226h420v54H0z" fill="#B9AD9B"/><path d="M96 0h176v226H96z" fill="#F3EDE2"/><path d="M108 0h152v226H108z" fill="${door}"/><path d="M124 10h54v80h-54zM190 10h54v80h-54zM124 106h54v100h-54zM190 106h54v100h-54z" fill="#fff" opacity=".12"/><circle cx="246" cy="112" r="6" fill="#E2B04A"/><path d="M120 222h186l18 26H102z" fill="#7C6A55"/><path d="M300 60h44v26h-44z" fill="#6B7480"/><path d="M306 72h32" stroke="#2E343C" stroke-width="3"/><g transform="translate(0 14)">${THING[kind]}</g></svg>`)}`;
    cache.set(kind, url);
  }
  return url;
}

/**
 * The page wears the shop's color: from the one color a shop picks, a whole
 * street by day and by night. Lightness is set per part, so text stays
 * readable whatever color comes in.
 */
type Lch = [lightness: number, chroma: number, hue: number];

const NO_COLOR = '#2F6F8F';

export type ShopStyle = Record<`--tk-${string}`, string>;

export function shopStyle(color: string | null, theme: 'light' | 'dark'): ShopStyle {
  const shop = parse(color) ? color! : NO_COLOR;
  const [l, c, h] = toLch(parse(shop)!);
  const tint = (lightness: number, share: number) => toHex([lightness, Math.min(c, 0.17) * share, h]);
  const dark = theme === 'dark';

  const sky = dark ? tint(0.225, 0.22) : tint(0.95, 0.17);
  const panel = dark ? tint(0.175, 0.11) : '#FFFFFF';
  const soft = dark ? tint(0.25, 0.25) : tint(0.965, 0.13);
  // Doors, van and buttons: the color itself, unless it would drown in the sky.
  const paint = dark ? toHex([clamp(l, 0.56, 0.85), c, h]) : toHex([clamp(l, 0.25, 0.8), c, h]);

  return {
    '--tk-sky': sky,
    '--tk-panel': panel,
    '--tk-ink': dark ? tint(0.96, 0.06) : tint(0.25, 0.4),
    '--tk-ink2': dark ? tint(0.79, 0.18) : tint(0.46, 0.4),
    '--tk-line': dark ? tint(0.32, 0.22) : tint(0.89, 0.14),
    '--tk-soft': soft,
    '--tk-far': dark ? tint(0.255, 0.32) : tint(0.915, 0.26),
    '--tk-wall1': dark ? tint(0.36, 0.42) : tint(0.86, 0.4),
    '--tk-wall2': dark ? tint(0.32, 0.4) : tint(0.905, 0.3),
    '--tk-wall3': dark ? tint(0.4, 0.44) : tint(0.82, 0.48),
    '--tk-roof': dark ? tint(0.28, 0.4) : tint(0.73, 0.55),
    '--tk-home': dark ? tint(0.62, 0.3) : '#FFFFFF',
    '--tk-deep': dark ? tint(0.34, 0.6) : tint(0.38, 0.75),
    '--tk-road': dark ? tint(0.13, 0.2) : tint(0.42, 0.42),
    '--tk-pane': dark ? tint(0.24, 0.3) : tint(0.97, 0.1),
    '--tk-leaf': dark ? '#2F5B47' : '#7FB08F',
    '--tk-shop': paint,
    '--tk-on-shop': contrast(paint, '#FFFFFF') >= 4.5 ? '#FFFFFF' : '#14110F',
    '--tk-link': readable([l, c, h], [sky, panel, soft], dark),
  };
}

/** The shop's color as text: moved lighter or darker until it reads on every ground given. */
function readable([l, c, h]: Lch, grounds: string[], dark: boolean): string {
  let lightness = l;
  let hex = toHex([lightness, c, h]);
  while (grounds.some((g) => contrast(hex, g) < 4.6) && (dark ? lightness < 0.98 : lightness > 0.05)) {
    lightness += dark ? 0.02 : -0.02;
    hex = toHex([lightness, c, h]);
  }
  return hex;
}

const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));

function parse(hex: string | null): [number, number, number] | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? '');
  return m && [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
}

const linear = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const gamma = (x: number) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);

function contrast(a: string, b: string): number {
  const light = (hex: string) => {
    const [r, g, bl] = parse(hex)!.map(linear);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl + 0.05;
  };
  const [x, y] = [light(a), light(b)];
  return Math.max(x, y) / Math.min(x, y);
}

/** sRGB to OKLCH, where equal steps in lightness look equal for every hue (Ottosson, 2020). */
function toLch(rgb: [number, number, number]): Lch {
  const [r, g, b] = rgb.map(linear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), Math.atan2(B, A)];
}

function toHex([L, c, h]: Lch): string {
  const A = c * Math.cos(h);
  const B = c * Math.sin(h);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return `#${rgb.map((x) => Math.round(clamp(gamma(clamp(x, 0, 1)), 0, 1) * 255).toString(16).padStart(2, '0')).join('')}`;
}

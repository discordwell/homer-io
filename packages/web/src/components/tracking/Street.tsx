import { useLayoutEffect, useRef, useState } from 'react';
import type { TrackingData, TrackingState, TrackingThing } from '@homer-io/shared';
import { Thing } from './Things.js';

/**
 * One street, always the same: the shop at its left end, your door at its right
 * end, and the houses of the people served before you in between. The state only
 * moves the van and the eye along it, so the picture is the progress bar.
 *
 * Street units, ground at y = 0. Your house begins at x = 0.
 */
const PLOT = 62;
const HOUSES = 5;
/** The free stretch before your door. The van is only on it when nobody else comes first. */
const FREE = 76;
const VAN_LENGTH = 90;
const SHOP = -716;
const HOME_HEIGHT = 171;

/** Where the picture is taken: what of the street has to be seen. */
interface Scene {
  see: [from: number, to: number];
  van: number;
  driving: boolean;
}

function sceneOf(state: TrackingState): Scene {
  const atHome: [number, number] = [-140, 190];
  const atShop: [number, number] = [SHOP - 40, SHOP + 290];
  const parked = { van: SHOP + 172, driving: false };
  switch (state.is) {
    case 'received':
    case 'planned':
    case 'cancelled':
      return { see: atShop, ...parked };
    case 'on_way': {
      const van = -FREE - Math.min(state.stopsBefore, HOUSES) * PLOT - VAN_LENGTH - 6;
      return { see: [van - 14, 122], van, driving: true };
    }
    case 'next':
      return { see: [-196, 134], van: -VAN_LENGTH - 14, driving: true };
    case 'arriving':
      return { see: [-150, 180], van: -38, driving: false };
    case 'delivered':
    case 'missed':
      // The van has gone on, out of the picture.
      return { see: atHome, van: 1500, driving: true };
  }
}

interface StreetProps {
  data: Pick<TrackingData, 'state' | 'thing' | 'street' | 'late'> & { shop: { name: string } };
  height?: number;
}

export function Street({ data: { state, shop, thing, street, late }, height = 232 }: StreetProps) {
  const scene = sceneOf(state);
  const atShop = state.is === 'received' || state.is === 'planned' || state.is === 'cancelled';
  return (
    <Stage see={scene.see} height={height}>
      <Shop name={shop.name} open={state.is !== 'cancelled'} />
      {atShop && <g transform={`translate(${SHOP + 148} 0)`}><Thing thing={thing} /></g>}
      <Home number={/^\d{1,5}/.exec(street ?? '')?.[0]} at={state.is} thing={thing} />
      {late && <StopLight x={scene.van + VAN_LENGTH + 13} />}
      {state.is !== 'received' && state.is !== 'cancelled' && <Van x={scene.van} letter={shop.name} driving={scene.driving} />}
    </Stage>
  );
}

/** A link that leads to no delivery: a street with a gap where the house should be. */
export function EmptyLot() {
  return (
    <Stage see={[-150, 210]} height={232}>
      <g transform="translate(30 0)">
        <rect x="-3" y="-92" width="6" height="92" rx="2" fill="var(--tk-deep)" />
        <path d="M-40 -88 H26 L40 -75 L26 -62 H-40Z" fill="var(--tk-shop)" />
        <text x="-4" y="-68" textAnchor="middle" fontSize="19" fontWeight="700" fill="var(--tk-on-shop)">?</text>
      </g>
      <Tree x={92} size={1} />
    </Stage>
  );
}

/** Sky, road and the quiet part of the street, seen through a window as wide as the page. */
function Stage({ see: [from, to], height, children }: { see: [number, number]; height: number; children: React.ReactNode }) {
  const [box, width] = useWidth();
  const ground = height - 26;
  const zoom = Math.min(width / (to - from), ground / HOME_HEIGHT);
  return (
    <svg ref={box} className="tk-street" height={height} aria-hidden="true">
      <rect y={ground} width="100%" height={26} fill="var(--tk-road)" />
      {width > 0 && <g className="tk-eye" style={{ transform: `translate(${width / 2}px, ${ground}px) scale(${zoom}) translate(${-(from + to) / 2}px, 0)` }}>
        <Skyline />
        <path d="M-2400 12 H2400" stroke="#FFFFFF" strokeOpacity=".32" strokeWidth="2" strokeDasharray="15 13" />
        {Array.from({ length: HOUSES }, (_, i) => <House key={i} x={-FREE - (i + 1) * PLOT} look={i} />)}
        <Tree x={-40} size={0.72} /><Tree x={-418} size={1.05} /><Tree x={-452} size={0.8} />
        {[128, 190, 268, 330, 392, 470, 532, 594, 656].map((x, i) => <House key={x} x={x} look={i + 1} />)}
        <Tree x={256} size={0.9} /><Tree x={458} size={1} />
        {[-782, -844, -906, -990, -1052, -1114].map((x, i) => <House key={x} x={x} look={i + 2} />)}
        {children}
      </g>}
    </svg>
  );
}

/** Zero until measured, so that the street does not slide into place when the page opens. */
function useWidth() {
  const box = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.clientWidth || el.getBoundingClientRect().width);
    const watch = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [box, width] as const;
}

const FAR = [[0, 58, 96], [58, 44, 70], [102, 66, 118], [168, 40, 84], [208, 72, 62], [280, 48, 106], [328, 58, 78], [386, 34, 128]];

function Skyline() {
  const step = 420;
  return (
    <g fill="var(--tk-far)">
      {Array.from({ length: 9 }, (_, n) => FAR.map(([x, w, h]) => <rect key={`${n}/${x}`} x={-2050 + n * step + x} y={-h} width={w + 1} height={h} />))}
    </g>
  );
}

const LOOKS = [
  { w: 52, h: 82, roof: 'gable', wall: 1 },
  { w: 50, h: 112, roof: 'flat', wall: 2 },
  { w: 54, h: 70, roof: 'hip', wall: 3 },
  { w: 50, h: 96, roof: 'gable', wall: 2 },
  { w: 54, h: 90, roof: 'hip', wall: 1 },
  { w: 50, h: 76, roof: 'flat', wall: 3 },
] as const;

function House({ x, look }: { x: number; look: number }) {
  const { w, h, roof, wall } = LOOKS[look % LOOKS.length];
  const rows = Math.floor((h - 44) / 28) + 1;
  return (
    <g transform={`translate(${x} 0)`}>
      <path fill="var(--tk-roof)" d={{
        gable: `M-4 ${-h} L${w / 2} ${-h - 23} L${w + 4} ${-h}Z`,
        flat: `M-3 ${-h - 6} H${w + 3} V${-h + 1} H-3Z`,
        hip: `M-4 ${-h} L9 ${-h - 19} H${w - 9} L${w + 4} ${-h}Z`,
      }[roof]} />
      <rect y={-h} width={w} height={h} fill={`var(--tk-wall${wall})`} />
      {Array.from({ length: rows }, (_, row) => [w * 0.18, w * 0.6].map((wx, col) => (
        <rect key={`${row}/${col}`} x={wx} y={-h + 13 + row * 28} width={w * 0.22} height="15" rx="1.5"
          fill={(row + col + look) % 4 === 0 ? 'var(--tk-lit)' : 'var(--tk-pane)'} />
      )))}
      <path d={`M${w / 2 - 7} 0 V-20 q0 -5 7 -5 t7 5 V0Z`} fill="var(--tk-roof)" />
    </g>
  );
}

function Tree({ x, size }: { x: number; size: number }) {
  return (
    <g transform={`translate(${x} 0) scale(${size})`}>
      <rect x="-2.5" y="-50" width="5" height="50" fill="var(--tk-roof)" />
      <path d="M0 -84 C20 -84 22 -56 17 -44 C13 -34 -13 -34 -17 -44 C-22 -56 -20 -84 0 -84Z" fill="var(--tk-leaf)" />
    </g>
  );
}

/** Your house: the biggest, the brightest, with the door in the shop's color. */
function Home({ number, at, thing }: { number?: string; at: TrackingState['is']; thing: TrackingThing }) {
  const awake = at !== 'missed';
  const open = at === 'delivered';
  const pane = awake ? 'var(--tk-lit)' : 'var(--tk-dim)';
  return (
    <g>
      <rect x="82" y="-168" width="13" height="40" fill="var(--tk-deep)" />
      <path d="M-10 -112 L54 -166 L118 -112Z" fill="var(--tk-deep)" />
      <rect y="-112" width="108" height="112" fill="var(--tk-home)" />
      <circle cx="54" cy="-131" r="8" fill={pane} />
      {[14, 68].map((x) => (
        <g key={x}>
          <rect x={x} y="-103" width="26" height="28" rx="2" fill={pane} />
          <path d={`M${x + 13} -103 v28 M${x} -89 h26`} stroke="var(--tk-home)" strokeWidth="2.2" />
          <rect x={x - 2} y="-75" width="30" height="3.5" rx="1" fill="var(--tk-roof)" />
        </g>
      ))}
      <rect x="12" y="-48" width="30" height="30" rx="2" fill={pane} />
      <path d="M27 -48 v30 M12 -33 h30" stroke="var(--tk-home)" strokeWidth="2.2" />
      {open && <path d="M62 -4 L50 8 H104 L92 -4Z" fill="var(--tk-lit)" opacity=".5" />}
      <rect x="59" y="-54" width="36" height="54" rx="2" fill="var(--tk-roof)" />
      <rect x="62" y="-51" width="30" height="51" fill={open ? '#FFEBB8' : 'var(--tk-shop)'} />
      {open
        ? <path d="M92 -51 l15 5 v49 l-15 -3z" fill="var(--tk-shop)" />
        : <><rect x="66" y="-46" width="22" height="14" rx="1.5" fill="var(--tk-on-shop)" opacity=".28" /><circle cx="87" cy="-24" r="2" fill="var(--tk-on-shop)" /></>}
      {number && <text x="77" y="-58" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="var(--tk-number)">{number}</text>}
      <rect x="54" y="-3" width="46" height="5" rx="1" fill="var(--tk-roof)" />
      {open && <g transform="translate(74 4)"><Thing thing={thing} /></g>}
      {at === 'missed' && (
        <g transform="rotate(-5 77 -32)">
          <rect x="68" y="-45" width="19" height="23" rx="1" fill="#FFF6D6" stroke="#D9B65C" strokeWidth=".8" />
          <path d="M71.5 -39.5 h12 M71.5 -35 h12 M71.5 -30.5 h7" stroke="#8A6A1C" strokeWidth="1.5" />
        </g>
      )}
    </g>
  );
}

function Shop({ name, open }: { name: string; open: boolean }) {
  const pane = open ? 'var(--tk-lit)' : 'var(--tk-dim)';
  const width = 130;
  const stripe = width / 10;
  return (
    <g transform={`translate(${SHOP} 0)`}>
      <rect width={width} height="116" y="-116" fill="var(--tk-home)" />
      <rect x="-5" y="-122" width={width + 10} height="9" rx="2" fill="var(--tk-deep)" />
      <rect x="8" y="-107" width={width - 16} height="24" rx="3" fill="var(--tk-deep)" />
      <text x={width / 2} y="-90.5" textAnchor="middle" fill="#FFFFFF" fontWeight="600"
        fontSize={Math.min(15, 190 / Math.max(name.length, 1))}>{name.length > 26 ? `${name.slice(0, 25)}…` : name}</text>
      <rect x="12" y="-58" width="64" height="44" rx="2" fill={pane} />
      <rect x="86" y="-60" width="32" height="60" rx="2" fill="var(--tk-shop)" />
      <rect x="91" y="-54" width="22" height="32" rx="1.5" fill={pane} />
      {Array.from({ length: 10 }, (_, i) => (
        <path key={i} d={`M${i * stripe} -78 h${stripe} v15 a${stripe / 2} 6 0 0 1 ${-stripe} 0Z`} fill={i % 2 ? '#FFFFFF' : 'var(--tk-shop)'} />
      ))}
    </g>
  );
}

function Van({ x, letter, driving }: { x: number; letter: string; driving: boolean }) {
  return (
    <g className="tk-van" data-driving={driving || undefined} style={{ transform: `translateX(${x}px)` }}>
      <path className="tk-beam" d="M88 -20 L190 -34 V4 H88Z" fill="url(#tk-beam)" />
      <defs>
        <linearGradient id="tk-beam"><stop stopColor="#FFE9A8" stopOpacity=".5" /><stop offset="1" stopColor="#FFE9A8" stopOpacity="0" /></linearGradient>
      </defs>
      <g className="tk-van-body">
        <path d="M0 -53 q0 -6 6 -6 h51 v49 H0z" fill="var(--tk-shop)" />
        <path d="M57 -47 h13 q5 0 8 5 l9 14 q2 3 2 6 v12 H57z" fill="var(--tk-shop)" />
        <path d="M62 -41 h8 q3 0 5 3 l6.5 10.5 H62z" fill="var(--tk-glass)" />
        <path d="M57 -59 V-10" stroke="var(--tk-on-shop)" strokeOpacity=".28" strokeWidth="1.5" />
        <rect y="-14" width="90" height="5" rx="1.5" fill="var(--tk-deep)" />
        <circle cx="87" cy="-20" r="2.6" fill="#FFE9A8" />
        <text x="28" y="-28" textAnchor="middle" fontSize="22" fontWeight="700" fill="var(--tk-on-shop)">{letter.slice(0, 1).toUpperCase()}</text>
      </g>
      {[19, 71].map((cx) => (
        <g key={cx} className="tk-wheel" style={{ transformOrigin: `${cx}px -8px` }}>
          <circle cx={cx} cy="-8" r="9" fill="#1B1518" /><circle cx={cx} cy="-8" r="3.8" fill="#E9E4E6" />
          <path d={`M${cx - 3.4} -8 h6.8 M${cx} -11.4 v6.8`} stroke="#1B1518" strokeWidth="1" />
        </g>
      ))}
    </g>
  );
}

/** Red, because we are late. */
function StopLight({ x }: { x: number }) {
  return (
    <g className="tk-van" style={{ transform: `translateX(${x}px)` }}>
      <rect x="-2" y="-54" width="4" height="54" fill="var(--tk-deep)" />
      <rect x="-8.5" y="-96" width="17" height="44" rx="5" fill="var(--tk-deep)" />
      <circle cx="0" cy="-86" r="9" fill="#FF5A4A" opacity=".25" />
      <circle cx="0" cy="-86" r="5" fill="#FF5A4A" /><circle cx="0" cy="-74" r="4.5" fill="#FFFFFF" opacity=".16" /><circle cx="0" cy="-62" r="4.5" fill="#FFFFFF" opacity=".16" />
    </g>
  );
}

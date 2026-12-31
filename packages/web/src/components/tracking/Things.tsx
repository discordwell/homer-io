import type { TrackingThing } from '@homer-io/shared';

/** The thing itself, standing on the ground at 0,0. About 40 wide. */
export function Thing({ thing }: { thing: TrackingThing }) {
  switch (thing) {
    case 'flowers':
      return (
        <g>
          <path d="M-3 -22 L-13 -36 M0 -22 V-42 M3 -22 L13 -36" stroke="#3F7D58" strokeWidth="2.4" />
          <path d="M-20 -27 q8 -5 13 3 q-9 5 -13 -3z M20 -29 q-8 -4 -13 4 q9 4 13 -4z" fill="#4E9A6C" />
          <circle cx="-12" cy="-37" r="7.5" fill="#F0719A" /><circle cx="-12" cy="-37" r="2.8" fill="#FFD98A" />
          <circle cx="12" cy="-38" r="7.5" fill="#FF9A5C" /><circle cx="12" cy="-38" r="2.8" fill="#7A2E12" />
          <circle cx="0" cy="-46" r="8.5" fill="#FFCB47" /><circle cx="0" cy="-46" r="3.2" fill="#8A5A00" />
          <circle cx="0" cy="-32" r="6.5" fill="#FFFFFF" /><circle cx="0" cy="-32" r="2.4" fill="#FFCB47" />
          <path d="M-14 -26 H14 L7 0 H-7Z" fill="#FFF6E6" />
          <path d="M-14 -26 H14 L10 -13 H-10Z" fill="var(--tk-shop)" opacity=".9" />
        </g>
      );
    case 'gift':
      return (
        <g>
          <path d="M0 -29 C-16 -45 -22 -27 0 -29 C16 -45 22 -27 0 -29Z" fill="none" stroke="var(--tk-shop)" strokeWidth="3.6" />
          <rect x="-16" y="-23" width="32" height="23" rx="1.5" fill="#FFF6E6" />
          <rect x="-19" y="-30" width="38" height="9" rx="1.5" fill="#FFFFFF" />
          <rect x="-3.5" y="-30" width="7" height="30" fill="var(--tk-shop)" />
        </g>
      );
    case 'furniture':
      return (
        <g>
          <path d="M-19 -3 v3 M19 -3 v3" stroke="#6B4A2E" strokeWidth="3.4" />
          <path d="M-17 -18 V-34 q0 -8 8 -8 H9 q8 0 8 8 V-18Z" fill="#E9A23B" />
          <rect x="-15" y="-21" width="30" height="11" rx="4" fill="#F6BE62" />
          <path d="M-24 -23 q0 -5 5 -5 t5 5 v11 H14 v-11 q0 -5 5 -5 t5 5 v18 q0 2 -2 2 H-22 q-2 0 -2 -2Z" fill="#D98C22" />
        </g>
      );
    case 'food':
      return (
        <g>
          <path d="M-7 -30 q0 -9 7 -9 t7 9" fill="none" stroke="#9B6B3C" strokeWidth="2.6" />
          <path d="M-15 -31 H15 L13 0 H-13Z" fill="#E7B77A" />
          <path d="M-15 -31 H15 L14.3 -21 H-14.3Z" fill="var(--tk-shop)" />
        </g>
      );
    case 'groceries':
      return (
        <g>
          <path d="M-9 -29 q-9 -8 -3 -17 q8 4 7 16z M-2 -29 q-3 -15 6 -20 q5 9 0 20z" fill="#4E9A6C" />
          <rect x="5" y="-45" width="6.5" height="20" rx="3" fill="#E8B96B" transform="rotate(12 8 -35)" />
          <path d="M-15 -30 H15 L13 0 H-13Z" fill="#E7B77A" />
          <path d="M-15 -30 H15 L14.6 -25 H-14.6Z" fill="#D69F5E" />
        </g>
      );
    case 'package':
      return (
        <g>
          <path d="M-13 -34 l4 -4 4 4 4.5 -4 4.5 4 4 -4 5 4 V0 H-13Z" fill="#F4E3C8" />
          <path d="M-13 -26 H13 V-19 H-13Z" fill="var(--tk-shop)" />
        </g>
      );
  }
}

const ICONS = {
  phone: 'M6.5 4h3l1.5 4-2 1.500a11 11 0 0 0 5.5 5.500l1.5-2 4 1.500v3a2 2 0 0 1-2 2A15.5 15.5 0 0 1 4.5 6a2 2 0 0 1 2-2z',
  pin: 'M12 21s7-6.2 7-11.500a7 7 0 0 0-14 0C5 14.8 12 21 12 21z M12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  pen: 'M4 20l1-4.500L16.5 4l3.5 3.500L8.5 19 4 20z M14 6.500l3.5 3.5',
  sign: 'M3 17c3-7 6-11 7-10s-3 9-1.5 9.500S12 12 13 12s0 3.5 1.5 3.500S17 14 21 14 M3 20.500h18',
  id: 'M3.5 6h17v12h-17z M8.5 12.500a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M5.8 15.800c.6-1.6 4.8-1.6 5.4 0 M14 10h4 M14 13.500h4',
  pay: 'M3 7h18v10H3z M12 14.500a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z M6 10v4 M18 10v4',
  make_room: 'M6 21V4h12v17 M3.5 21h17 M14.5 12.500v.5',
  old_piece: 'M5 12V7.500A2.5 2.5 0 0 1 7.5 5h9A2.5 2.5 0 0 1 19 7.500V12 M3 13.500a2 2 0 0 1 4 0V15h10v-1.500a2 2 0 0 1 4 0V19H3z M6 19v2 M18 19v2',
  check: 'M5 12.500l4.5 4.500L19 7.5',
} as const;

export function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg className="tk-icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>
  );
}

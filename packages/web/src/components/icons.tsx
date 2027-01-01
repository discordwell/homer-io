import type { ReactNode } from 'react';

/** Line icons, 20 by 20, in the color of the text around them. */
const DRAWN = {
  today: <><circle cx="12" cy="12" r="3.6" /><path d="M12 3v2.4M12 18.6V21M3 12h2.4M18.6 12H21M5.6 5.6l1.7 1.7M16.7 16.7l1.7 1.7M18.4 5.6l-1.7 1.7M7.3 16.7l-1.7 1.7" /></>,
  plan: <><path d="M4 6h9M4 12h16M4 18h6" /><circle cx="16.5" cy="6" r="2" /><circle cx="13.5" cy="18" r="2" /></>,
  orders: <><path d="M4 8.2 12 4l8 4.2v7.6L12 20l-8-4.2z" /><path d="M4 8.2l8 4.2 8-4.2M12 12.4V20" /></>,
  routes: <><circle cx="6" cy="18.5" r="2" /><circle cx="18" cy="5.5" r="2" /><path d="M8 18.5h7.2a3.2 3.2 0 0 0 0-6.4H8.8a3.2 3.2 0 0 1 0-6.4H16" /></>,
  messages: <path d="M4 5.5h16v11H9.5L5.5 20v-3.5H4z" />,
  drivers: <><circle cx="12" cy="8" r="3.6" /><path d="M5 20c.6-3.8 3.3-5.8 7-5.8s6.4 2 7 5.8" /></>,
  vehicles: <><path d="M3 16.5V6.5h11v10M14 10h4l3 3.6v2.9" /><circle cx="7.5" cy="17" r="2" /><circle cx="17.5" cy="17" r="2" /><path d="M9.5 17h6M3 16.5h2.5M19.5 17H21" /></>,
  numbers: <path d="M4 20h16M6.5 16.5v-5M12 16.5V5M17.5 16.5v-8" />,
  settings: <><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></>,
  bringIn: <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M4.5 19.5h15" />,
  more: <path d="M4 7h16M4 12h16M4 17h16" />,
  leave: <path d="M14 5H5.5v14H14M10 12h10M16.5 8.5 20 12l-3.5 3.5" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  phone: <path d="M6.2 4h3l1.5 4-2 1.6a11.5 11.5 0 0 0 5.7 5.7l1.6-2 4 1.5v3A1.7 1.7 0 0 1 18.2 19.6C10.7 19.2 4.8 13.3 4.4 5.8A1.7 1.7 0 0 1 6.2 4z" />,
  again: <><path d="M19.5 12a7.5 7.5 0 1 1-2.3-5.4" /><path d="M19.8 3.8v4h-4" /></>,
  check: <path d="M5 12.5 10 17.5 19.5 7" />,
  clock: <><circle cx="12" cy="12" r="8" /><path d="M12 7.5V12l3 2" /></>,
  door: <><path d="M7 20V4.5h10V20M4.5 20h15" /><path d="M14 12.5v.1" /></>,
  forward: <path d="M9.5 6l6 6-6 6" />,
  back: <path d="M14.5 6l-6 6 6 6" />,
  grow: <path d="M14 4.5h5.5V10M10 19.5H4.5V14M19.5 4.5 13 11M4.5 19.5 11 13" />,
  shrink: <path d="M19.5 10H14V4.5M4.5 14H10v5.5M14 10l6-6M10 14l-6 6" />,
  send: <path d="M12 19V5M6 11l6-6 6 6" />,
  speak: <><path d="M12 3.5a2.6 2.6 0 0 0-2.6 2.6v5.4a2.6 2.6 0 0 0 5.2 0V6.1A2.6 2.6 0 0 0 12 3.5z" /><path d="M6 11.2a6 6 0 0 0 12 0M12 17.2v3.3" /></>,
  loud: <><path d="M4.5 9.5v5h3.2L12 18.5v-13L7.7 9.5z" /><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" /></>,
  careful: <><path d="M12 4.5 3.8 19h16.4z" /><path d="M12 10.5v3.8M12 16.6v.1" /></>,
  ask: <><path d="M4 5.5h16v11H9.5L5.5 20v-3.5H4z" /><path d="M8.5 11h.1M12 11h.1M15.5 11h.1" /></>,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof DRAWN;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {DRAWN[name]}
    </svg>
  );
}

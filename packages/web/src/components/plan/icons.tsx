const base = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export const UndoIcon = () => <svg {...base}><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg>;
export const FindIcon = () => <svg {...base} width={16} height={16}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>;
export const CloseIcon = () => <svg {...base}><path d="M6 6l12 12M18 6 6 18" /></svg>;
export const EarlierIcon = () => <svg {...base}><path d="M15 6l-6 6 6 6" /></svg>;
export const LaterIcon = () => <svg {...base}><path d="M9 6l6 6-6 6" /></svg>;
export const DownIcon = () => <svg {...base}><path d="M6 9l6 6 6-6" /></svg>;
export const PinIcon = () => <svg {...base} width={11} height={11} strokeWidth={2.6}><path d="M12 21v-7M7 14h10l-2-4V4H9v6z" /></svg>;
export const SentIcon = () => <svg {...base} width={13} height={13} strokeWidth={2.8}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
export const PhoneIcon = () => <svg {...base} width={16} height={16}><path d="M6 3h3l2 5-2.5 1.5a12 12 0 0 0 6 6L16 13l5 2v3a3 3 0 0 1-3 3A15 15 0 0 1 3 6a3 3 0 0 1 3-3z" /></svg>;
export const HomeIcon = () => <svg {...base} width={16} height={16}><path d="M4 11.5 12 4.5l8 7M6 10v9h12v-9" /></svg>;

import { Icon } from '../icons.js';

export function Call({ name, phone }: { name: string; phone: string | null }) {
  if (!phone) return null;
  return <a className="today-call" href={`tel:${phone.replace(/[^\d+]/g, '')}`} aria-label={`Call ${name}, ${phone}`}><Icon name="phone" /></a>;
}

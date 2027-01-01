/** How numbers, times and names read in an answer. */
export interface Shop {
  timezone: string;
  units: 'imperial' | 'metric';
}

export const first = (name: string) => name.split(' ')[0];
export const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
export const of = (name: string) => `${name}${name.endsWith('s') ? '’' : '’s'}`;

export function list(names: string[], most = Infinity): string {
  if (names.length > most) return `${names.slice(0, most).join(', ')} and ${names.length - most} more`;
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function minutes(n: number): string {
  if (n < 90) return `${n} min`;
  const hours = Math.round(n / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

/** "3:54 PM", with the day when that is not today. */
export function clock(at: Date | string, { timezone }: Pick<Shop, 'timezone'>, now = new Date()): string {
  const date = new Date(at);
  const day = (d: Date) => d.toLocaleDateString('en-US', { timeZone: timezone, weekday: 'short', month: 'short', day: 'numeric' });
  const time = date.toLocaleTimeString('en-US', { timeZone: timezone, hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' ');
  return day(date) === day(now) ? time : `${day(date)}, ${time}`;
}

/** "2:00 PM to 4:00 PM", or "by 4:00 PM" for a promise that began at midnight. */
export function promise(from: Date | string | null, until: Date | string | null, shop: Pick<Shop, 'timezone'>): string {
  if (!from || !until) return 'Any time';
  const start = clock(from, shop);
  return /(^|, )12:00 AM$/.test(start) ? `by ${clock(until, shop)}` : `${start} to ${clock(until, shop)}`;
}

export function far(km: number, { units }: Pick<Shop, 'units'>): string {
  const n = units === 'metric' ? km : km / 1.609344;
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units === 'metric' ? 'km' : 'mi'}`;
}

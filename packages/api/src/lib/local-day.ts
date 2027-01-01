/** Milliseconds the wall clock in `zone` is ahead of UTC at that instant. */
function ahead(at: number, zone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(at);
  const n = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(at / 1000) * 1000;
}

/** The date on the wall in `zone`, as "2026-12-31". */
export function localDate(at: Date, zone: string): string {
  return new Date(at.getTime() + ahead(at.getTime(), zone)).toISOString().slice(0, 10);
}

/**
 * The instant from which seconds count so that they read as the clock on the
 * wall: noon minus twelve hours. On the two days a year when the clocks
 * change, that is not midnight, and the working hours still come out right.
 */
export function dayOrigin(date: string, zone: string): Date {
  const noon = Date.parse(`${date}T12:00:00Z`);
  const guess = noon - ahead(noon, zone);
  return new Date(noon - ahead(guess, zone) - 12 * 3600_000);
}

export function nextDate(date: string): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + 24 * 3600_000).toISOString().slice(0, 10);
}

/** A shop's day ends at four in the morning, not at midnight: a late round is still today's. */
export const NIGHT_MS = 4 * 3_600_000;
export const shopDate = (at: Date, zone: string): string => localDate(new Date(at.getTime() - NIGHT_MS), zone);

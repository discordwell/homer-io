const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When something happened, as told by a driver's phone. Without a net it
 * arrives hours later. A phone with a wrong clock is held between `notBefore`
 * (by default a day ago) and now, never refused: the parcel is delivered.
 */
export function tapTime(told: string | undefined, notBefore?: Date | null): Date {
  const now = Date.now();
  if (!told) return new Date(now);
  const earliest = notBefore?.getTime() ?? now - DAY_MS;
  return new Date(Math.min(now, Math.max(earliest, Date.parse(told))));
}

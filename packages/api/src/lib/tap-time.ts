const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When something happened, as told by a driver's phone. Without a net it
 * arrives hours later. A phone with a wrong clock is held between a day ago
 * and now, never refused: the parcel is delivered.
 */
export function tapTime(told: string | undefined): Date {
  const now = Date.now();
  if (!told) return new Date(now);
  return new Date(Math.min(now, Math.max(now - DAY_MS, Date.parse(told))));
}

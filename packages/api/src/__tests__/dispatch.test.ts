import { describe, expect, it } from 'vitest';
import { daySetupSchema, planDaySchema, savePlanSchema } from '@homer-io/shared';
import { dayOrigin, localDate } from '../lib/local-day.js';
import { jobOf } from '../modules/dispatch/day.js';

const VAN = '550e8400-e29b-41d4-a716-446655440000';
const ORDER = '660e8400-e29b-41d4-a716-446655440001';

describe('what the dispatch endpoints accept', () => {
  it('plans without any wish, and with a limit of stops', () => {
    expect(planDaySchema.parse({})).toEqual({});
    expect(planDaySchema.parse({ date: '2026-12-31', maxStops: 25 }).maxStops).toBe(25);
    expect(() => planDaySchema.parse({ maxStops: 0 })).toThrow();
    expect(() => planDaySchema.parse({ date: 'tomorrow' })).toThrow();
  });

  it('saves a plan only with real ids', () => {
    expect(savePlanSchema.parse({ date: '2026-12-31', version: 'a', routes: { [VAN]: [ORDER] } }).pinned).toEqual([]);
    expect(() => savePlanSchema.parse({ date: '2026-12-31', version: 'a', routes: { [VAN]: ['x'] } })).toThrow();
  });

  it('takes working hours as they are on the clock', () => {
    expect(daySetupSchema.parse({ workday: { from: '08:30', to: '17:00' } }).workday?.from).toBe('08:30');
    expect(() => daySetupSchema.parse({ workday: { from: '8', to: '25:00' } })).toThrow();
  });
});

describe('the clock of the day', () => {
  it('reads eight at eight, also on the day the clocks change', () => {
    for (const date of ['2026-12-31', '2026-03-08', '2026-11-01']) {
      const eight = new Date(dayOrigin(date, 'America/Los_Angeles').getTime() + 8 * 3600_000);
      expect(eight.toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles' })).toBe('8:00:00 AM');
    }
  });

  it('knows the date where the shop is', () => {
    expect(localDate(new Date('2026-12-31T05:00:00Z'), 'America/Los_Angeles')).toBe('2026-12-30');
  });
});

describe('an order whose promise is already broken', () => {
  const order = (start: string, end: string) => ({
    id: ORDER, priority: 'normal', packageCount: 1, weight: null, volume: null, serviceDurationMinutes: null,
    timeWindowStart: new Date(start), timeWindowEnd: new Date(end),
  }) as unknown as Parameters<typeof jobOf>[0];
  const origin = new Date('2026-12-31T00:00:00Z');
  const nine = 9 * 3600;

  it('is due at once when it was promised for an earlier day', () => {
    const job = jobOf(order('2026-12-30T10:00:00Z', '2026-12-30T12:00:00Z'), 1, origin, nine, 4);
    expect(job.window).toEqual([nine - 60, nine]);
    expect(job.priority).toBeGreaterThan(1);
  });

  it('keeps the window that was promised for today', () => {
    const job = jobOf(order('2026-12-31T10:00:00Z', '2026-12-31T12:00:00Z'), 1, origin, nine, 4);
    expect(job.window).toEqual([10 * 3600, 12 * 3600]);
    expect(job.priority).toBe(1);
  });
});

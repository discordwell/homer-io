import { expect, it } from 'vitest';
import { shopDate } from './local-day.js';

// Just after midnight a demo shop showed the failures of the evening before twice: as history and as today.
it('counts the small hours to the day before', () => {
  expect(shopDate(new Date('2027-01-01T08:35:00Z'), 'America/Los_Angeles')).toBe('2026-12-31');
  expect(shopDate(new Date('2027-01-01T12:05:00Z'), 'America/Los_Angeles')).toBe('2027-01-01');
});

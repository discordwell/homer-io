import { beforeEach, expect, it, vi } from 'vitest';

const kept = vi.hoisted(() => { process.env.GEOCODER = 'census'; return new Map<string, unknown>(); });
vi.mock('./cache.js', () => ({ cacheGet: async (k: string) => kept.get(k) ?? null, cacheSet: async (k: string, v: unknown) => { kept.set(k, v); } }));

const { findPlace } = await import('./find-place.js');
const address = { street: '24 Oak St Apt 3', city: 'San Francisco', state: 'CA', zip: '94102', country: 'US' };
const asked = vi.fn();
const census = (matches: unknown[]) => { asked.mockResolvedValue(new Response(JSON.stringify({ result: { addressMatches: matches } }))); };
beforeEach(() => { kept.clear(); asked.mockReset(); vi.stubGlobal('fetch', asked); });

// Orders typed in by hand or read from a file never got a place on the map, so nobody could plan them.
it('finds the place of an address, whatever the flat', async () => {
  census([{ coordinates: { x: -122.42, y: 37.775 } }]);
  expect(await findPlace(address)).toEqual({ lat: 37.775, lng: -122.42 });
  expect(asked.mock.calls[0][0].searchParams.get('street')).toBe('24 Oak St');
});

it('asks once for an address nobody knows, and again after the geocoder was down', async () => {
  census([]);
  expect(await findPlace(address)).toBeNull();
  expect(await findPlace(address)).toBeNull();
  expect(asked).toHaveBeenCalledTimes(1);

  asked.mockRejectedValue(new Error('down'));
  const other = { ...address, street: '9 Elm St' };
  expect(await findPlace(other)).toBeNull();
  census([{ coordinates: { x: 1, y: 2 } }]);
  expect(await findPlace(other)).toEqual({ lat: 2, lng: 1 });
});

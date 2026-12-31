import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SF_PLACES, SF_SHOP } from './sf-places.js';
import { metersBetween, streetTrip, type LngLat } from './streets.js';

/** Demo orders once lay on random points, some of them in the Pacific. */
describe('demo places without a router', () => {
  beforeAll(() => { vi.stubGlobal('fetch', () => Promise.reject(new TypeError('no router'))); });
  afterAll(() => { vi.unstubAllGlobals(); });

  it('each lies on a street and can be reached from the shop and back', async () => {
    const shop: LngLat = [SF_SHOP[3], SF_SHOP[2]];
    for (const [name, , lat, lng] of SF_PLACES) {
      const there = await streetTrip(shop, [lng, lat]);
      const back = await streetTrip([lng, lat], shop);
      expect(there.streets && back.streets, name).toBe(true);
      expect(metersBetween(there.line.at(-1)!, [lng, lat]), name).toBeLessThan(60);
      expect(there.seconds, name).toBeLessThan(40 * 60);
    }
  });
});

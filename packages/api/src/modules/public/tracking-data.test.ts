import { describe, it, expect } from 'vitest';
import { buildTracking, type TrackingFacts } from './tracking-data.js';

const NOW = new Date('2026-06-03T21:00:00Z');

/** A bouquet on its way: one stop first, the van in between. */
function facts(order: Partial<TrackingFacts['order']> = {}, rest: Partial<TrackingFacts> = {}): TrackingFacts {
  return {
    order: {
      id: 'o1', status: 'in_transit', recipientName: 'Emma Lindqvist', deliveryAddress: { street: '1 Main St' },
      deliveryLat: '37.7694', deliveryLng: '-122.4447', isGift: true, showSender: false,
      senderName: 'Jonas Weber', giftMessage: 'Happy birthday!', customerPlace: null, customerNote: null, customerThanks: null,
      timeWindowStart: null, timeWindowEnd: null, completedAt: null, failureCategory: null, ...order,
    } as TrackingFacts['order'],
    industry: 'florist',
    timezone: 'America/Los_Angeles',
    shop: { name: 'Fern & Fable', color: null, phone: null, logoUrl: null },
    route: { status: 'in_progress', plannedStartAt: null },
    driver: { name: 'Alex Rivera', at: [-122.43, 37.77], seenAt: NOW },
    others: [{ at: [-122.4395, 37.7668], before: true, open: true }],
    arrival: new Date(NOW.getTime() + 20 * 60_000),
    way: null,
    proof: null,
    ...rest,
  };
}

describe('a gift stays a surprise until it is delivered (regression)', () => {
  it('gives away neither card, sender nor flowers while it is on its way', () => {
    const page = buildTracking(facts(), NOW);
    expect(page.gift).toEqual({ from: null, message: null });
    expect(page.thing).toBe('gift');
    expect(JSON.stringify(page)).not.toMatch(/Jonas|Happy birthday|flowers/);
  });

  it('opens the card at delivery, with first names only', () => {
    const page = buildTracking(facts({ status: 'delivered', completedAt: NOW }), NOW);
    expect(page.gift).toEqual({ from: 'Jonas', message: 'Happy birthday!' });
    expect(page.thing).toBe('flowers');
    expect(JSON.stringify(page)).not.toMatch(/Weber|Lindqvist|Rivera/);
  });

  it('names the sender early when the sender allowed it, and still keeps the card shut', () => {
    expect(buildTracking(facts({ showSender: true }), NOW).gift).toEqual({ from: 'Jonas', message: null });
  });
});

describe('where the van is (regression)', () => {
  const van = (f: TrackingFacts) => {
    const { state } = buildTracking(f, NOW);
    return 'van' in state ? state.van : null;
  };

  it('shows it on a running route and never once the route is called off', () => {
    expect(van(facts())).toEqual({ at: [-122.43, 37.77], exact: true });
    expect(van(facts({}, { route: { status: 'cancelled', plannedStartAt: null } }))).toBeNull();
  });

  it('gives only the neighborhood while it stands at another customer\'s door', () => {
    const shown = van(facts({}, { driver: { name: 'Alex Rivera', at: [-122.4396, 37.7668], seenAt: NOW } }));
    expect(shown?.exact).toBe(false);
    expect(shown?.at).not.toEqual([-122.4396, 37.7668]);
  });
});

describe('who took it', () => {
  const page = (takenBy: string | null, notes: string | null) =>
    buildTracking(facts({ status: 'delivered', completedAt: NOW }, { proof: { takenBy, notes, photos: [] } }), NOW).state;

  it('says neighbor, not "With", when the driver wrote where it is as the signer', () => {
    expect(page('With a neighbor, Kim 1286', null)).toMatchObject({ left: 'neighbor', takenBy: null });
    expect(page(null, 'At the door')).toMatchObject({ left: 'door', takenBy: null });
    expect(page('Emma Lindqvist', null)).toMatchObject({ left: null, takenBy: 'Emma' });
  });
});

import type { TrackingData, TrackingState } from '@homer-io/shared';
import type { LngLat } from '../map/index.js';

/** Three invented shops, for the public demo and for the picture in the settings. */
export type SampleShop = 'flowers' | 'furniture' | 'pharmacy';

type Constant = Pick<TrackingData, 'shop' | 'thing' | 'recipient' | 'street' | 'gift' | 'todo' | 'places'> & { driver: string };

const SHOPS: Record<SampleShop, Constant> = {
  flowers: {
    shop: { name: 'Fern & Fable', color: '#B4235A', phone: '(415) 555-0142', logoUrl: null },
    thing: 'flowers', recipient: 'Emma', driver: 'Alex', street: '248 Cole St', todo: [], places: ['door', 'neighbor'],
    gift: { from: 'Jonas', message: 'Happy birthday, Emma!\nMay this year be full of long summer evenings and good friends.' },
  },
  furniture: {
    shop: { name: 'Harbor House', color: '#1F5C99', phone: '(415) 555-0177', logoUrl: null },
    thing: 'furniture', recipient: 'Daniel', driver: 'Sam', street: '248 Cole St', places: [], gift: null,
    todo: [{ kind: 'make_room', people: 2, assembly: true }, { kind: 'old_piece' }],
  },
  pharmacy: {
    shop: { name: 'Linden Pharmacy', color: '#0E7C66', phone: '(415) 555-0119', logoUrl: null },
    thing: 'package', recipient: 'Ruth', driver: 'Jamie', street: '248 Cole St', places: [], gift: null, todo: [{ kind: 'sign' }],
  },
};

/** The moments of one delivery, in order. */
export const SAMPLE_STEPS = ['planned', 'three', 'two', 'one', 'next', 'arriving', 'delivered'] as const;
export type SampleStep = (typeof SAMPLE_STEPS)[number];

const WAY: LngLat[] = [
  [-122.42142, 37.75991], [-122.42, 37.7602], [-122.42013, 37.76179], [-122.43501, 37.76089], [-122.43581, 37.76902],
  [-122.43636, 37.76994], [-122.43683, 37.77023], [-122.43702, 37.77128], [-122.44366, 37.77043], [-122.44348, 37.7695], [-122.44469, 37.76935],
];
const HOME = WAY[WAY.length - 1];

export function sampleTracking(which: SampleShop, step: SampleStep, now: number): TrackingData {
  const constant = SHOPS[which];
  const over = step === 'delivered';
  const secret = constant.gift && !over;
  return {
    ...constant,
    orderId: `sample-${which}`,
    now: new Date(now).toISOString(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    thing: secret ? 'gift' : constant.thing,
    gift: secret ? { from: null, message: null } : constant.gift,
    driver: step === 'planned' ? null : constant.driver,
    home: HOME,
    state: stateAt(step, now, constant.recipient),
    late: null,
    todo: over ? [] : constant.todo,
    wish: { place: null, note: null },
    canWrite: !over,
    thanks: null,
  };
}

function stateAt(step: SampleStep, now: number, recipient: string): TrackingState {
  const at = (minutes: number) => new Date(Math.round(now / 300_000 + minutes / 5) * 300_000).toISOString();
  const onWay = (stopsBefore: number, place: number): TrackingState => ({
    is: 'on_way', stopsBefore, window: { from: at(stopsBefore * 9), to: at(stopsBefore * 9 + 10 + stopsBefore * 5) }, van: { at: WAY[place], exact: true },
  });
  switch (step) {
    case 'planned': return { is: 'planned', day: at(60), window: { from: at(60), to: at(180) } };
    case 'three': return onWay(3, 0);
    case 'two': return onWay(2, 2);
    case 'one': return onWay(1, 3);
    case 'next': return { is: 'next', eta: new Date(now + 4 * 60_000).toISOString(), van: { at: WAY[4], exact: true }, way: WAY.slice(4) };
    case 'arriving': return { is: 'arriving', van: { at: HOME, exact: true } };
    case 'delivered': return { is: 'delivered', at: new Date(now).toISOString(), takenBy: recipient, left: null, photos: [] };
  }
}

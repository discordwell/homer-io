import type { GeneratedAddress } from '../../lib/geocoding.js';
import type { orders } from '../../lib/db/schema/orders.js';

const FIRST = [
  'Ada', 'Bruno', 'Carmen', 'Dev', 'Elif', 'Felix', 'Grace', 'Hugo', 'Ines', 'Jamal', 'Kiko', 'Leo', 'Mina', 'Noor',
  'Oscar', 'Priya', 'Quinn', 'Ruth', 'Sami', 'Tess', 'Uma', 'Viktor', 'Wen', 'Yara', 'Zoe',
];
const LAST = [
  'Abbott', 'Bianchi', 'Castillo', 'Dunn', 'Ekwueme', 'Fontaine', 'Greer', 'Holloway', 'Ito', 'Jansen', 'Kapoor',
  'Lindqvist', 'Moreau', 'Nakamura', 'Okafor', 'Petrov', 'Quintero', 'Rahman', 'Sorensen', 'Tran', 'Underwood', 'Vega', 'Whitlock', 'Yilmaz',
];
const ITEMS = [
  'Pink and white tulips', 'A dozen red roses', 'White lilies', 'Mixed wildflowers', 'Orchid in a pot', 'Sunflowers',
  'Daisies in a jar', 'Peonies', 'Lavender and eucalyptus', 'Succulent planter', 'Table centerpiece', 'Hand-tied bouquet',
];
const NOTES = [
  'Gate code 4411.', 'Call first, please.', 'Leave it with the front desk.', 'Dog in the yard. Ring at the gate.', 'Back door, past the garages.',
  'Third floor, no elevator.', 'It is a surprise. Do not call.', 'Buzzer 12.', 'For a party. Do not be late.', 'Please ring twice.',
];
const CARDS = [
  'Happy birthday! We miss you.', 'Congratulations on the new home.', 'Thank you for everything.', 'Get well soon.',
  'Just because.', 'Happy anniversary. Here is to many more.', 'So proud of you.',
];

const pick = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)];
const chance = (p: number) => Math.random() < p;

export const personName = () => `${pick(FIRST)} ${pick(LAST)}`;
/** Numbers from 555-0100 to 555-0199 belong to nobody. */
export const phoneNumber = () => `(415) 555-01${String(Math.floor(Math.random() * 100)).padStart(2, '0')}`;
export const flowerItem = () => pick(ITEMS);

/** An order for flowers to one address, without its times. */
export function flowerOrder(tenantId: string, place: GeneratedAddress): typeof orders.$inferInsert {
  const gift = chance(0.7);
  return {
    tenantId,
    recipientName: personName(),
    recipientPhone: phoneNumber(),
    deliveryAddress: { street: place.name, city: place.city, state: place.state, zip: place.zip },
    deliveryLat: String(place.lat),
    deliveryLng: String(place.lng),
    packageCount: chance(0.15) ? 2 : 1,
    weight: (2 + Math.random() * 6).toFixed(1),
    serviceDurationMinutes: 3 + Math.floor(Math.random() * 3),
    priority: chance(0.12) ? 'high' : 'normal',
    requiresPhoto: chance(0.3),
    notes: chance(0.55) ? pick(NOTES) : null,
    customFields: { item: flowerItem() },
    isGift: gift,
    ...(gift ? { senderName: personName(), senderPhone: phoneNumber(), giftMessage: pick(CARDS) } : {}),
  };
}

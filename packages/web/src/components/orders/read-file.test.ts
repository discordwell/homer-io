import { describe, expect, it } from 'vitest';
import { readOrders } from './read-file.js';

const now = new Date(2027, 0, 5, 9, 0);

describe('orders from a file', () => {
  // A capital N in "Name" was refused, and "Deliver by" vanished without a word.
  it('reads the headers people write', () => {
    const { rows, unused, missing } = readOrders([{ Name: 'Tilda Moss', 'Street Address': '1415 Grove St', City: 'San Francisco', State: 'CA', 'ZIP Code': '94117', 'Deliver by': '3pm', 'Card message': 'Happy birthday!', 'Vase color': 'blue' }], now);
    expect(rows[0]).toMatchObject({ name: 'Tilda Moss', street: '1415 Grove St', zip: '94117', gift_message: 'Happy birthday!', time_window_end: new Date(2027, 0, 5, 15, 0).toISOString() });
    expect(unused).toEqual(['Vase color']);
    expect(missing).toEqual([]);
  });

  it('takes the day from its own column', () => {
    const [row] = readOrders([{ name: 'A', street: 'x', city: 'y', date: '2027-01-08', from: '10:30 AM', until: '14:00' }], now).rows;
    expect(row.time_window_start).toBe(new Date(2027, 0, 8, 10, 30).toISOString());
    expect(row.time_window_end).toBe(new Date(2027, 0, 8, 14, 0).toISOString());
  });
});

import { useMemo } from 'react';
import { DriverScreen } from '../components/driver/DriverScreen.js';
import '../components/driver/driver.css';
import { TrackingView } from '../components/tracking/TrackingView.js';
import type { Day, HomeChoice } from './day.js';
import type { Now } from './now.js';
import { customerInFocus, driverOf, msOf, trackingOf } from './phones.js';

export type PhoneSide = 'customer' | 'driver';

const nothing = () => {};

/** The phone of a customer or a driver at this moment of the day: the same screens the product has. */
export function DayPhone({ day, now, side, picked, onHome }: { day: Day; now: Now; side: PhoneSide; picked: string | null; onHome: (choice: HomeChoice) => void }) {
  const customer = side === 'customer' ? customerInFocus(day, now, picked) : null;
  const van = useMemo(() => now.vans.find((v) => v.id === picked)
    ?? now.vans.find((v) => v.id === (now.decision?.van ?? now.orders.get(customerInFocus(day, now, null) ?? '')?.van)) ?? now.vans[0], [day, now, picked]);

  if (side === 'driver') {
    if (now.t < day.planned) return <p className="demo-phone-wait">No route yet</p>;
    const { route, work } = driverOf(day, now, van);
    return (
      <div className="demo-phone-inert" inert>
        <DriverScreen key={van.id} route={route} work={work} view="now" now={msOf(now.t)} onWork={nothing} onView={nothing} onStart={nothing} onEnd={nothing} />
      </div>
    );
  }
  if (!customer) return <p className="demo-phone-wait">No orders yet</p>;
  return (
    <TrackingView key={customer} data={trackingOf(day, now, customer)} now={msOf(now.t)}
      onWish={async (wish) => { if (now.decision?.id === 'home' && (wish.place === 'again' || wish.place === 'neighbor')) onHome(wish.place); }}
      onThanks={async () => {}} />
  );
}

/** Says whose phone it is. */
export function phoneOwner(day: Day, now: Now, side: PhoneSide, picked: string | null): string {
  const customer = customerInFocus(day, now, picked);
  if (side === 'customer') return day.data.orders.find((o) => o.id === customer)?.name ?? '';
  return (now.vans.find((v) => v.id === (picked ?? now.decision?.van ?? now.orders.get(customer ?? '')?.van)) ?? now.vans[0]).name;
}

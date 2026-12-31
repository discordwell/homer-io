import { useEffect, useMemo, useState } from 'react';
import { DriverScreen } from '../components/driver/DriverScreen.js';
import '../components/driver/driver.css';
import { TrackingView } from '../components/tracking/TrackingView.js';
import { loadDay, MINUTE, type DayData } from './day-data.js';
import { playDay } from './day.js';
import { nowOf } from './now.js';
import { DecisionCard, VanList } from './parts.js';
import { driverOf, msOf, trackingOf } from './phones.js';
import './demo.css';

const nothing = () => {};
const done = async () => {};

/** The same moment in the office, in the van and at the customer's, from the demo day. */
export default function ThreeScreens() {
  const [data, setData] = useState<DayData | null>(null);
  useEffect(() => { loadDay('flowers').then(setData); }, []);
  return data && <Screens data={data} />;
}

function Screens({ data }: { data: DayData }) {
  const { office, stuck, driver, customer } = useMemo(() => {
    const day = playDay(data);
    const decision = day.decisions[0];
    const moment = decision.from + 30;
    // A van at a door, and a gift that is the next stop.
    const inVan = nowOf(day, moment + 9 * MINUTE);
    const van = inVan.vans.find((v) => v.state === 'door' && inVan.orders.has(v.job ?? '')) ?? inVan.vans[0];
    const gift = data.orders.filter((o) => o.gift).map((o) => {
      for (let t = moment; t < day.ends; t += MINUTE) {
        const now = nowOf(day, t);
        const o2 = now.orders.get(o.id)!;
        if (o2.state === 'next' && o2.before === 0 && o2.time - t < 9 * MINUTE) return { now, id: o.id, wait: o2.time - t };
      }
      return null;
    }).filter((x) => x !== null).sort((a, b) => b.wait - a.wait)[0];
    return { office: nowOf(day, moment), stuck: decision, driver: { ...driverOf(day, inVan, van), now: inVan.t }, customer: { data: trackingOf(day, gift.now, gift.id), now: gift.now.t } };
  }, [data]);

  return (
    <div className="three">
      <figure>
        <div className="three-office demo-still" inert>
          <VanList now={office} planned picked={null} onPick={nothing} />
          <DecisionCard decision={stuck} left={1} onDecide={nothing} />
        </div>
        <figcaption><b>Office</b>What needs you now, and what each answer costs.</figcaption>
      </figure>
      <figure>
        <div className="three-phone"><div inert><DriverScreen route={driver.route} work={driver.work} view="now" now={msOf(driver.now)} onWork={nothing} onView={nothing} onStart={nothing} onEnd={nothing} /></div></div>
        <figcaption><b>Driver</b>One stop, one button. Works without a net.</figcaption>
      </figure>
      <figure>
        <div className="three-phone"><div inert><TrackingView data={customer.data} now={msOf(customer.now)} mapReady={false} onWish={done} onThanks={done} /></div></div>
        <figcaption><b>Customer</b>When, where, who. Just a link.</figcaption>
      </figure>
    </div>
  );
}

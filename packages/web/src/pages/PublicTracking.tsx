import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { TrackingNothing, TrackingView } from '../components/tracking/TrackingView.js';
import { say, timeOf } from '../components/tracking/words.js';
import { useTracking, type Tracking } from '../hooks/useTracking.js';

export function PublicTrackingPage() {
  const { orderId = '' } = useParams<{ orderId: string }>();
  return <TrackingPage orderId={orderId} />;
}

/** The page behind the link in a customer's text message. It only fetches; what it shows is `TrackingView`. */
export function TrackingPage({ orderId }: { orderId: string }) {
  const { tracking, retry, sendWish, sendThanks } = useTracking(orderId);
  const now = useClock(tracking);
  const mapReady = useAfterFirstPaint(tracking.is === 'here');

  const title = tracking.is === 'here' ? `${say(tracking.data, now).title.replace('\n', ' ')} | ${tracking.data.shop.name}` : 'Your delivery';
  useEffect(() => { document.title = title; }, [title]);

  switch (tracking.is) {
    case 'loading': return null;
    case 'unknown': return <div className="tk-page"><TrackingNothing kind="unknown" /></div>;
    case 'down': return <div className="tk-page"><TrackingNothing kind="down" onRetry={retry} /></div>;
    case 'here': {
      const { data, lost } = tracking;
      return (
        <div className="tk-page">
          <TrackingView data={data} now={now} onWish={sendWish} onThanks={sendThanks} mapReady={mapReady}
            lostSince={lost ? timeOf(data.now, data.timezone, true) : undefined} />
        </div>
      );
    }
  }
}

/** The server's time, going on between two answers, so that the minutes count down by themselves. */
function useClock(tracking: Tracking): number {
  const ahead = tracking.is === 'here' ? tracking.ahead : 0;
  const [phone, setPhone] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setPhone(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  return phone + ahead;
}

function useAfterFirstPaint(shown: boolean): boolean {
  const [after, setAfter] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(setAfter, 250, true);
    return () => clearTimeout(timer);
  }, [shown]);
  return after;
}

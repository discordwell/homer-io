import { useEffect, useState } from 'react';
import { TrackingNothing, TrackingView } from '../components/tracking/TrackingView.js';
import { shopStyle } from '../components/tracking/shop-colors.js';
import { say, timeOf } from '../components/tracking/words.js';
import { useTracking, type Tracking } from '../hooks/useTracking.js';
import { useThemeStore } from '../stores/theme.js';

/** The page behind the link in a customer's text message. It only fetches; what it shows is `TrackingView`. */
export function TrackingPage({ orderId }: { orderId: string }) {
  const { tracking, retry, sendWish, sendThanks } = useTracking(orderId);
  const now = useClock(tracking);
  const mapReady = useAfterFirstPaint(tracking.is === 'here');
  useBrowserFrame(tracking, now);

  switch (tracking.is) {
    case 'loading': return <p className="tk-wait">Looking for your delivery</p>;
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

/** The tab says when it comes, and the phone's own bars take the color of the sky. */
function useBrowserFrame(tracking: Tracking, now: number) {
  const theme = useThemeStore((s) => s.resolved);
  const data = tracking.is === 'here' ? tracking.data : null;
  const title = data ? `${say(data, now).title.replace('\n', ' ')} | ${data.shop.name}` : 'Your delivery';
  const sky = shopStyle(data?.shop.color ?? null, theme)['--tk-sky'];
  useEffect(() => { document.title = title; }, [title]);
  useEffect(() => { document.querySelector('meta[name="theme-color"]')?.setAttribute('content', sky); }, [sky]);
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

import { useEffect, useState } from 'react';
import type { TrackingData, TrackingWish } from '@homer-io/shared';
import { TrackingView } from './TrackingView.js';
import { SAMPLE_STEPS, sampleTracking, type SampleShop } from './samples.js';
import './tracking-phone.css';

/** The customer's page in the hand of a customer: the real component in a phone frame. Notes and thanks stay in the frame. */
export function TrackingPhone({ data, now }: { data: TrackingData; now: number }) {
  const [said, setSaid] = useState<{ order: string; wish?: TrackingWish; thanks?: string }>({ order: data.orderId });
  if (said.order !== data.orderId) setSaid({ order: data.orderId });
  const shown = { ...data, wish: said.wish ?? data.wish, thanks: said.thanks ?? data.thanks };
  return (
    <div className="tk-phone">
      <div className="tk-screen" tabIndex={0} role="region" aria-label={`What a customer of ${data.shop.name} sees`}>
        <TrackingView key={data.orderId} data={shown} now={now}
          onWish={async (wish) => setSaid({ ...said, wish })} onThanks={async (thanks) => setSaid({ ...said, thanks })} />
      </div>
    </div>
  );
}

const STEP_SECONDS = 6;

/** Plays one delivery of an invented shop from the plan to the door, again and again until somebody touches it. */
export function TrackingDemo({ shop }: { shop: SampleShop }) {
  const [step, setStep] = useState(0);
  const [touched, setTouched] = useState(false);
  const [start] = useState(Date.now);
  useEffect(() => {
    if (touched) return;
    const timer = setInterval(() => setStep((s) => (s + 1) % SAMPLE_STEPS.length), STEP_SECONDS * 1000);
    return () => clearInterval(timer);
  }, [touched]);
  const now = start + step * 60_000;
  return (
    <div className="tk-demo" onPointerDown={() => setTouched(true)} onKeyDown={() => setTouched(true)}>
      <TrackingPhone data={sampleTracking(shop, SAMPLE_STEPS[step], now)} now={now} />
    </div>
  );
}

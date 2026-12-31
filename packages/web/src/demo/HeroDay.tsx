import { useEffect, useMemo, useRef, useState } from 'react';
import { MapView, type HomerMapHandle } from '../components/map/index.js';
import { loadDay, type DayData, type ShopKind } from './day-data.js';
import { clockText, playDay } from './day.js';
import { nowOf } from './now.js';
import { useDayDrawing, vansOf } from './useDayDrawing.js';
import { usePlayback } from './usePlayback.js';

/** A shop's morning behind a landing page: runs by itself, again and again. Without a shop, vans and streets only. */
export default function HeroDay({ shop }: { shop?: ShopKind }) {
  const [data, setData] = useState<DayData | null>(null);
  useEffect(() => { loadDay(shop ?? 'pharmacy').then(setData); }, [shop]);
  return data && <Running key={data.kind} data={data} named={!!shop} />;
}

function Running({ data, named }: { data: DayData; named: boolean }) {
  const day = useMemo(() => playDay(data), [data]);
  const starts = day.chapters.find((c) => c.id === 'road')!.t + 60;
  const map = useRef<HomerMapHandle>(null);
  const { t: at, seek, playing, setPlaying } = usePlayback(day, (t) => map.current?.moveVans(vansOf(nowOf(day, t), null)));
  useEffect(() => { seek(starts); }, [seek, starts]);
  useEffect(() => {
    if (playing) return;
    seek(starts);
    setPlaying(true);
  }, [playing, seek, setPlaying, starts]);

  const t = Math.max(starts, at);
  const now = useMemo(() => nowOf(day, t), [day, t]);
  const { routes, stops, places } = useDayDrawing(day, now, null);
  const last = now.events.at(-1);
  const [wide] = useState(() => window.innerWidth > 900);
  const side = wide ? Math.round(window.innerWidth * 0.42) : 24;

  return (
    <>
      <MapView ref={map} routes={routes} stops={stops} places={named ? places : []} interactive={false} center={data.at} zoom={11.6}
        fitKey="hero" fitTo={data.orders.map((o) => o.at)} padding={{ top: wide ? 100 : 24, bottom: wide ? 60 : 70, left: side, right: 24 }} />
      {named && <div className="hero-now" aria-hidden="true">
        <b>{clockText(t)}</b>
        <span key={last?.text} className={last?.kind}>{last?.kind === 'delivered' ? `Delivered: ${last.text}` : last?.text}</span>
      </div>}
    </>
  );
}

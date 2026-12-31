import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { MapView, type HomerMapHandle, type MapRoute, type MapStop, type MapVan } from '../components/map/index.js';
import { vanColor } from '../components/map/van-colors.js';
import { ThemeToggle } from '../components/ThemeToggle.js';
import { loadDay, type DayData, type ShopKind } from './day-data.js';
import { clockText, first, playDay, type Choices, type Decision } from './day.js';
import { nowOf, roadAhead, type Now } from './now.js';
import { usePlayback } from './usePlayback.js';
import { DayEnd } from './DayEnd.js';
import { DecisionCard, EventList, ShopTabs, Timeline, VanList } from './parts.js';
import { SandboxDialog } from './SandboxForm.js';
import './demo.css';

const KINDS: ShopKind[] = ['flowers', 'furniture', 'pharmacy'];

export default function DemoPage() {
  const [params, setParams] = useSearchParams();
  const wanted = params.get('shop') as ShopKind;
  const kind = KINDS.includes(wanted) ? wanted : 'flowers';
  const [data, setData] = useState<DayData | null>(null);
  useEffect(() => {
    let live = true;
    loadDay(kind).then((d) => { if (live) setData(d); });
    return () => { live = false; };
  }, [kind]);

  return (
    <div className="demo">
      <header className="demo-top">
        <Link to="/" className="demo-logo">HOMER<span>.</span></Link>
        <ShopTabs kinds={KINDS} kind={kind} onPick={(k) => setParams({ shop: k }, { replace: true })} />
        <div className="demo-top-end">
          <SandboxDialog />
          <ThemeToggle compact className="theme-toggle" />
        </div>
      </header>
      {data?.kind === kind ? <Stage key={kind} data={data} /> : <div className="demo-stage" />}
    </div>
  );
}

function Stage({ data }: { data: DayData }) {
  const [params] = useSearchParams();
  const [choices, setChoices] = useState<Choices>({});
  const [yours, setYours] = useState<Decision['id'][]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const day = useMemo(() => playDay(data, choices), [data, choices]);
  const map = useRef<HomerMapHandle>(null);

  const vansAt = useCallback((now: Now): MapVan[] => now.vans.filter((v) => v.state !== 'shop' && v.state !== 'back').map((v) => {
    const noticed = v.state === 'stuck' && now.events.some((e) => e.kind === 'stuck' && e.van === v.id);
    return {
      id: v.id, at: v.at, heading: v.heading, color: vanColor(v.index).line, ink: vanColor(v.index).ink, name: first(v.name),
      alert: noticed, note: noticed ? `standing ${Math.round(v.still / 60)} min` : '', dim: picked !== null && picked !== v.id,
    };
  }), [picked]);

  const play = usePlayback(day, (t) => map.current?.moveVans(vansAt(nowOf(day, t))));
  const { seek } = play;
  useEffect(() => {
    // ?at=9:20 opens at that moment, for a link into the story.
    const at = /^(\d{1,2}):(\d\d)$/.exec(params.get('at') ?? '');
    seek(at ? Number(at[1]) * 3600 + Number(at[2]) * 60 : day.begins);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the stage opens
  }, []);
  const t = Math.max(day.begins, play.t);
  const now = useMemo(() => nowOf(day, t), [day, t]);

  const road = day.chapters.find((c) => c.id === 'road')!.t;
  const drawn = Math.min(1, Math.max(0, (t - day.planned) / (road - day.planned)));
  const routes = useMemo<MapRoute[]>(() => now.vans.map((v) => {
    const coords = roadAhead(day, now, v.index);
    return {
      id: v.id, color: vanColor(v.index).line, dim: picked !== null && picked !== v.id,
      coords: drawn < 1 ? coords.slice(0, Math.ceil(coords.length * drawn)) : coords,
    };
  }), [day, now, drawn, picked]);
  const stops = useMemo<MapStop[]>(() => [...now.orders.values()].map((o) => {
    const van = o.van ? now.vans.find((v) => v.id === o.van)! : null;
    const color = van ? vanColor(van.index) : null;
    const state = o.state === 'open' ? 'waiting' : o.state === 'delivered' || o.state === 'neighbor' ? 'done' : o.state === 'nobody' ? 'failed' : o.state === 'planned' ? 'open' : 'next';
    return {
      id: o.order.id, at: o.order.at, color: color?.line, ink: color?.ink, label: o.seq ? String(o.seq) : '', state,
      dim: picked !== null && o.van !== picked,
    };
  }), [now, picked]);
  const places = useMemo(() => [{ id: 'shop', kind: 'depot' as const, at: data.at, label: data.name }], [data]);

  function decide(decision: Decision, option: Decision['options'][number]['id']) {
    setChoices((c) => ({ ...c, [decision.id]: option }));
    setYours((y) => [...y, decision.id]);
    seek(decision.until);
  }
  function again() {
    setChoices({});
    setYours([]);
    setPicked(null);
    seek(day.begins);
    play.setPlaying(true);
  }

  return (
    <div className="demo-stage" data-clock={clockText(t)} data-delivered={now.delivered}>
      <div className="demo-map">
        <MapView ref={map} routes={routes} stops={stops} places={places}
          center={data.at} zoom={11.8} fitKey={data.kind} fitTo={data.orders.map((o) => o.at)} controls={false} padding={44}
          onVanClick={(id) => setPicked((p) => (p === id ? null : id))}
          onStopClick={(id) => setPicked(now.orders.get(id)?.van ?? null)} onMapClick={() => setPicked(null)} />
        <div className="demo-clock"><b>{clockText(t)}</b><span>{status(now, day.planned)}</span></div>
        {now.decision && <DecisionCard key={now.decision.id} decision={now.decision} left={(now.decision.until - t) / (now.decision.until - now.decision.from)}
          onDecide={(o) => decide(now.decision!, o)} />}
        {t >= day.ends && <DayEnd day={day} now={now} yours={yours.length} onAgain={again} />}
      </div>
      <aside className="demo-side">
        <VanList now={now} planned={t >= day.planned} picked={picked} onPick={(id) => setPicked((p) => (p === id ? null : id))} />
        <EventList now={now} orders={data.orders} />
      </aside>
      <Timeline day={day} t={t} playing={play.playing} fast={play.fast}
        onPlay={() => (t >= day.ends ? again() : play.setPlaying(!play.playing))} onFast={() => play.setFast(!play.fast)}
        onSeek={(to) => { seek(to); play.setPlaying(true); }} />
    </div>
  );
}

function status(now: Now, planned: number): string {
  if (now.t < planned) return `${now.orders.size} orders in`;
  if (now.delivered === now.orders.size) return 'All delivered';
  return `${now.delivered} of ${now.orders.size} delivered`;
}

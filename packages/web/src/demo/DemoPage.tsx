import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { Plan } from '@homer-io/shared/planning';
import { MapView, type HomerMapHandle } from '../components/map/index.js';
import { ThemeToggle } from '../components/ThemeToggle.js';
import { loadDay, type DayData, type ShopKind } from './day-data.js';
import { clockText, playDay, type Choices, type Decision } from './day.js';
import { nowOf, type Now } from './now.js';
import { useDayDrawing, vansOf } from './useDayDrawing.js';
import { usePlayback } from './usePlayback.js';
import { AskHomer } from './AskHomer.js';
import { DayEnd } from './DayEnd.js';
import { DecisionCard, EventList, ShopTabs, Timeline, VanList } from './parts.js';
import { DayPhone } from './DayPhone.js';
import { phoneOwner, type PhoneSide } from './phones.js';
import { SandboxDialog } from './SandboxForm.js';
import './demo.css';

const PlanMorning = lazy(() => import('./PlanMorning.js'));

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
  const [yours, setYours] = useState<(Decision['id'] | 'plan')[]>([]);
  const [planning, setPlanning] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  /** On a small screen one of the three is seen at a time; on a large one the office always is. */
  const [seen, setSeen] = useState<'office' | PhoneSide>('office');
  const side: PhoneSide = seen === 'office' ? 'customer' : seen;
  const day = useMemo(() => playDay(data, choices), [data, choices]);
  const map = useRef<HomerMapHandle>(null);

  const play = usePlayback(day, (t) => map.current?.moveVans(vansOf(nowOf(day, t), picked)));
  const { seek } = play;
  useEffect(() => {
    // ?at=9:20 opens at that moment, for a link into the story.
    const at = /^(\d{1,2}):(\d\d)$/.exec(params.get('at') ?? '');
    seek(at ? Number(at[1]) * 3600 + Number(at[2]) * 60 : day.begins);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the stage opens
  }, []);
  const t = Math.max(day.begins, play.t);
  const now = useMemo(() => nowOf(day, t), [day, t]);

  const { routes, stops, places } = useDayDrawing(day, now, picked);

  function decide(decision: Decision, option: Decision['options'][number]['id']) {
    setChoices((c) => ({ ...c, [decision.id]: option }));
    setYours((y) => [...y, decision.id]);
    seek(decision.until);
  }
  function openPlan() {
    play.setPlaying(false);
    setPlanning(true);
  }
  function sendOut(plan: Plan) {
    setPlanning(false);
    setChoices({ plan });
    setYours(['plan']);
    setPicked(null);
    seek(playDay(data, { plan }).chapters.find((c) => c.id === 'road')!.t);
    play.setPlaying(true);
  }
  function again() {
    setChoices({});
    setYours([]);
    setPicked(null);
    seek(day.begins);
    play.setPlaying(true);
  }

  return (
    <div className="demo-stage" data-seen={seen} data-clock={clockText(t)} data-delivered={now.delivered}>
      <div className="demo-map">
        <MapView ref={map} routes={routes} stops={stops} places={places}
          center={data.at} zoom={11.8} fitKey={data.kind} fitTo={data.orders.map((o) => o.at)} controls={false} padding={{ top: 84, bottom: 40, left: 40, right: 40 }}
          onVanClick={(id) => setPicked((p) => (p === id ? null : id))}
          onStopClick={(id) => setPicked(now.orders.get(id)?.van ?? null)} onMapClick={() => setPicked(null)} />
        <div className="demo-clock"><b>{clockText(t)}</b><span>{status(now, day.planned)}</span></div>
        {t >= day.planned && t < day.ends && <AskHomer day={day} now={now} onPoint={setPicked}
          onText={(m) => setChoices((c) => ({ ...c, texts: [...(c.texts ?? []), { t, ...m }] }))} />}
        {now.decision && <DecisionCard key={now.decision.id} decision={now.decision} left={(now.decision.until - t) / (now.decision.until - now.decision.from)}
          onDecide={(o) => decide(now.decision!, o)} />}
        {t >= day.ends && <DayEnd day={day} now={now} yours={yours.length} onAgain={again} />}
      </div>
      <nav className="demo-sides" aria-label="Whose screen">
        {(['office', 'customer', 'driver'] as const).map((x) => (
          <button key={x} type="button" className={x} aria-pressed={x === 'office' ? seen === 'office' : side === x} data-now={seen === x || undefined} onClick={() => setSeen(x)}>
            {{ office: 'Office', customer: 'Customer', driver: 'Driver' }[x]}
          </button>
        ))}
      </nav>
      <section className="demo-phone" aria-label={`${phoneOwner(day, now, side, picked)}, phone`}>
        <h2>{phoneOwner(day, now, side, picked)}</h2>
        <div className="demo-phone-frame"><div className="demo-phone-screen">
          <DayPhone day={day} now={now} side={side} picked={picked} onHome={(o) => now.decision && decide(now.decision, o)} />
        </div></div>
      </section>
      <aside className="demo-side">
        <button type="button" className="demo-change" disabled={t < day.planned} onClick={openPlan}>Change the plan</button>
        <VanList now={now} planned={t >= day.planned} picked={picked} onPick={(id) => setPicked((p) => (p === id ? null : id))} />
        <EventList now={now} orders={data.orders} />
      </aside>
      <Timeline day={day} t={t} playing={play.playing} fast={play.fast}
        onPlay={() => (t >= day.ends ? again() : play.setPlaying(!play.playing))} onFast={() => play.setFast(!play.fast)}
        onSeek={(to) => { seek(to); play.setPlaying(true); }} />
      {planning && <Suspense fallback={null}><PlanMorning data={data} plan={day.plan} onSend={sendOut} onClose={() => { setPlanning(false); play.setPlaying(true); }} /></Suspense>}
    </div>
  );
}

function status(now: Now, planned: number): string {
  if (now.t < planned) return `${now.orders.size} orders in`;
  if (now.delivered === now.orders.size) return 'All delivered';
  return `${now.delivered} of ${now.orders.size} delivered`;
}

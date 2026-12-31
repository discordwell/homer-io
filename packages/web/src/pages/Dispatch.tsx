import { useCallback, useEffect, useRef, useState } from 'react';
import type { DayBoard, DayPlan, Plan, PlanJob } from '@homer-io/shared/planning';
import { api } from '../api/client.js';
import { LoadingSpinner } from '../components/LoadingSpinner.js';
import { seenBy, withPlan } from '../components/plan/board.js';
import { DaySetup } from '../components/plan/DaySetup.js';
import { PlanBoard } from '../components/plan/PlanBoard.js';
import { listOf } from '../components/plan/words.js';
import { useToast } from '../components/Toast.js';
import { PlacePin } from '../components/orders/PlacePin.js';
import type { OrderRow } from '../components/orders/types.js';
import { useOrdersChanged } from '../hooks/useOrdersChanged.js';
import { useSocket } from '../hooks/useSocket.js';

const REFRESH_MS = 120_000;
const DAY_MS = 864e5;

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const why = (err: unknown) => (err instanceof Error ? err.message : 'That did not work');

/** Fetches the day, saves what the board changes, and follows what other dispatchers do. */
export function DispatchPage() {
  const { toast } = useToast();
  const socket = useSocket();
  const [wanted, setWanted] = useState(() => new URLSearchParams(window.location.search).get('date') ?? '');
  const [day, setDay] = useState<DayBoard | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<'plan' | 'send' | null>(null);
  const [settingUp, setSettingUp] = useState(false);
  const [unplaced, setUnplaced] = useState<OrderRow | null>(null);
  const [clock, setClock] = useState(() => Date.now());

  // One request at a time, in order: each save names the version it changes.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  /** The day as the server has it, without what is not saved yet. */
  const saved = useRef<DayBoard | null>(null);
  const edits = useRef(0);
  const inTurn = useCallback((work: () => Promise<void>) => {
    queue.current = queue.current.then(work);
    return queue.current;
  }, []);

  const show = useCallback((next: DayBoard) => {
    saved.current = next;
    setDay(next);
    setFailed(null);
  }, []);
  /** Takes in a saved plan, and says who has it before their eyes already. */
  const settle = useCallback((next: DayPlan) => {
    if (!saved.current) return;
    const seen = seenBy(saved.current, next.plan);
    saved.current = { ...saved.current, ...next };
    if (seen.length) toast(`${listOf(seen)} ${seen.length === 1 ? 'sees' : 'see'} the change`, 'success');
  }, [toast]);
  const load = useCallback((date: string) => inTurn(async () => {
    const before = edits.current;
    try {
      const next = await api.get<DayBoard>(`/dispatch/day${date ? `?date=${date}` : ''}`);
      if (before === edits.current) show(next);
    } catch (err) {
      setFailed(why(err));
    }
  }), [inTurn, show]);

  useEffect(() => { void load(wanted); }, [load, wanted]);

  const date = day?.date;
  useEffect(() => {
    if (!date) return;
    const again = () => {
      if (document.visibilityState !== 'visible') return;
      setClock(Date.now());
      void load(date);
    };
    const timer = setInterval(again, REFRESH_MS);
    document.addEventListener('visibilitychange', again);
    const heard = (e: { date: string; version: string }) => {
      // After our own save the version is known by the time its turn comes.
      void inTurn(async () => { if (e.date === date && e.version !== saved.current?.version) void load(date); });
    };
    socket?.on('dispatch:changed', heard);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
      socket?.off('dispatch:changed', heard);
    };
  }, [date, socket, load, inTurn]);

  useOrdersChanged(() => { if (date) void load(date); });

  const change = useCallback((plan: Plan, pinned: string[]) => {
    const edit = ++edits.current;
    setDay((d) => d && withPlan(d, plan, pinned));
    void inTurn(async () => {
      if (edit !== edits.current || !date) return; // a later change saves this one with it
      try {
        const next = await api.put<DayPlan>('/dispatch/plan', { date, version: saved.current?.version, routes: plan.routes, pinned });
        settle(next);
        if (edit === edits.current) setDay((d) => d && { ...d, ...next });
      } catch (err) {
        toast(why(err), 'error');
        void load(date);
      }
    });
  }, [date, inTurn, load, settle, toast]);

  function run(kind: 'plan' | 'send', rearrange?: boolean) {
    setBusy(kind);
    void inTurn(async () => {
      try {
        const next = await api.post<DayPlan>(`/dispatch/${kind}`, { date, rearrange });
        settle(next);
        // Orders that came in since the board was loaded are planned as well.
        const known = new Set(day?.problem.jobs.map((j) => j.id));
        if ([...Object.values(next.plan.routes).flat(), ...next.plan.left].every((id) => known.has(id))) setDay((d) => d && { ...d, ...next });
        else void load(date!);
        if (kind === 'send') toast('Sent. The drivers see their routes now.', 'success');
      } catch (err) {
        toast(why(err), 'error');
        void load(date!);
      } finally {
        setBusy(null);
      }
    });
  }

  function put(path: string, body: unknown) {
    return inTurn(async () => {
      try {
        show(await api.put<DayBoard>(`${path}?date=${date}`, body));
      } catch (err) {
        toast(why(err), 'error');
      }
    });
  }

  function promise(orderId: string, window: [number, number] | null) {
    const iso = (t: number) => new Date(Date.parse(day!.origin) + t * 1000).toISOString();
    const jobs = (list: PlanJob[]) => list.map((j) => (j.id === orderId ? { ...j, window: window ?? undefined } : j));
    setDay((d) => d && { ...d, problem: { ...d.problem, jobs: jobs(d.problem.jobs) } });
    void api.patch(`/orders/${orderId}`, { timeWindow: window && { start: iso(window[0]), end: iso(window[1]) } })
      .catch((err) => toast(why(err), 'error')).then(() => load(date!));
  }

  if (!day) {
    return failed
      ? <div className="pb-failed"><p>{failed}</p><button type="button" onClick={() => void load(wanted)}>Try again</button></div>
      : <LoadingSpinner />;
  }

  const now = (clock - Date.parse(day.origin)) / 1000;
  const today = addDays(day.date, Math.floor(now / 86400));
  const tomorrow = addDays(today, 1);
  const pick = (d: string) => { window.history.replaceState(null, '', `?date=${d}`); setWanted(d); };

  return (
    <>
      <PlanBoard key={day.date} day={day} busy={busy} now={day.date === today ? now : undefined}
        title={new Date(`${day.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
        extra={(
          <>
            <span className="pb-switch" role="group" aria-label="Day">
              <button type="button" aria-pressed={day.date === today} onClick={() => pick(today)}>Today</button>
              <button type="button" aria-pressed={day.date === tomorrow} onClick={() => pick(tomorrow)}>Tomorrow</button>
            </span>
            <button type="button" className="pb-setup" data-open={day.start.guessed || undefined} onClick={() => setSettingUp(true)}>
              {day.start.guessed ? 'Where do the vans start?' : 'Start and hours'}
            </button>
          </>
        )}
        onPlace={(id) => void api.get<OrderRow>(`/orders/${id}`).then(setUnplaced, (err) => toast(why(err), 'error'))}
        onChange={change} onPlan={(rearrange) => run('plan', rearrange)} onSend={() => run('send')}
        onPromise={promise} onVanDay={(id, works) => void put(`/dispatch/vans/${id}`, { works })} />
      {unplaced && <PlacePin order={unplaced} near={day.start.at} onClose={() => setUnplaced(null)} onSaved={() => { setUnplaced(null); void load(day.date); }} />}
      {settingUp && <DaySetup day={day} onClose={() => setSettingUp(false)} onSave={(setup) => { setSettingUp(false); void put('/dispatch/setup', setup); }} />}
    </>
  );
}

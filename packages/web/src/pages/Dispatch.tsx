import { useCallback, useEffect, useRef, useState } from 'react';
import type { DayBoard, DayPlan, Plan } from '@homer-io/shared/planning';
import { api } from '../api/client.js';
import { LoadingSpinner } from '../components/LoadingSpinner.js';
import { withPlan } from '../components/plan/board.js';
import { DaySetup } from '../components/plan/DaySetup.js';
import { PlanBoard } from '../components/plan/PlanBoard.js';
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
  const version = useRef('');
  const edits = useRef(0);
  const inTurn = useCallback((work: () => Promise<void>) => {
    queue.current = queue.current.then(work);
    return queue.current;
  }, []);

  const show = useCallback((next: DayBoard) => {
    version.current = next.version;
    setDay(next);
    setFailed(null);
  }, []);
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
      void inTurn(async () => { if (e.date === date && e.version !== version.current) void load(date); });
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
        const saved = await api.put<DayPlan>('/dispatch/plan', { date, version: version.current, routes: plan.routes, pinned });
        version.current = saved.version;
        if (edit === edits.current) setDay((d) => d && { ...d, ...saved });
      } catch (err) {
        toast(why(err), 'error');
        void load(date);
      }
    });
  }, [date, inTurn, load, toast]);

  function run(kind: 'plan' | 'send') {
    setBusy(kind);
    void inTurn(async () => {
      try {
        const saved = await api.post<DayPlan>(`/dispatch/${kind}`, { date });
        version.current = saved.version;
        // Orders that came in since the board was loaded are planned as well.
        const known = new Set(day?.problem.jobs.map((j) => j.id));
        if ([...Object.values(saved.plan.routes).flat(), ...saved.plan.left].every((id) => known.has(id))) setDay((d) => d && { ...d, ...saved });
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
        onChange={change} onPlan={() => run('plan')} onSend={() => run('send')}
        onVanOff={(id, off) => void put(`/dispatch/vans/${id}`, { off })} />
      {unplaced && <PlacePin order={unplaced} near={day.start.at} onClose={() => setUnplaced(null)} onSaved={() => { setUnplaced(null); void load(day.date); }} />}
      {settingUp && <DaySetup day={day} onClose={() => setSettingUp(false)} onSave={(setup) => { setSettingUp(false); void put('/dispatch/setup', setup); }} />}
    </>
  );
}

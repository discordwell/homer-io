import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { NoNetError } from '../../api/client.js';
import { DriverScreen, type DriverView } from '../../components/driver/DriverScreen.js';
import { OfficeChat } from '../../components/driver/OfficeChat.js';
import { LoadingSpinner } from '../../components/LoadingSpinner.js';
import { useDriverPosition } from '../../hooks/useDriverPosition.js';
import { useAuthStore } from '../../stores/auth.js';
import { netLine, openDriver, shownRoute, sync, undoable, useDriverStore } from '../../stores/driver.js';
import { useMessagesStore } from '../../stores/messages.js';
import { DriverMe } from './DriverMe.js';

const VIEWS: DriverView[] = ['now', 'list', 'map', 'office', 'me'];

/** The driver's phone at /driver: the day from the store, one view per address, so that the phone's back button works. */
export function DriverPage() {
  const navigate = useNavigate();
  const { view: asked } = useParams();
  const view = VIEWS.find((v) => v === asked) ?? 'now';
  const userId = useAuthStore((s) => s.user?.id);
  const logout = useAuthStore((s) => s.logout);
  const s = useDriverStore();
  const now = useNow();
  const { route, next } = useMemo(() => shownRoute(s, now), [s, now]);
  const driving = route?.state === 'running';

  useEffect(() => userId ? openDriver(userId) : undefined, [userId]);
  useDriverPosition(driving);
  const chat = useChat(route?.id ?? null, view === 'office', userId);

  const slip = undoable(s.deeds, now);

  const line = s.refused.length > 0
    ? <button type="button" className="drv-refused" onClick={s.forgetRefused}>Not saved: {s.refused.join(', ')}. Tell the office. <b>OK</b></button>
    : slip && !s.work.ended ? <button type="button" className="drv-slip" onClick={() => { s.undo(); navigate('/driver'); }}>{slip.end.as === 'delivered' ? 'Delivered' : slip.end.reason}: {slip.street} <b>Undo</b></button>
    : netLine(s, now);

  return (
    <div className="drv-page">
      <DriverScreen
        route={route} next={next} work={s.work} view={view} now={now} position={s.position?.at ?? null} line={line} unread={chat.unread}
        onWork={s.setWork} onStart={() => route && s.start(route.id)} onEnd={(stop, end) => route && s.end(route, stop, end)}
        onUndo={s.undo} onNext={() => next && s.goTo(next.id)}
        onView={(to) => navigate(to === 'now' ? '/driver' : `/driver/${to}`, { replace: view !== 'now' })}
        empty={<Empty />}
        office={route && <OfficeChat messages={chat.messages} waiting={s.deeds.flatMap((d) => d.kind === 'say' && !d.sent ? [d.body] : [])}
          onSend={(body) => chat.send(body).catch((err) => { if (err instanceof NoNetError) s.say(route.id, body); else throw err; })} />}
        me={<DriverMe driving={driving} onSignOut={() => { s.forgetDay(); logout(); }} />}
      />
    </div>
  );
}

function Empty() {
  const { ready, day, net, problem } = useDriverStore();
  if (!ready || (!day && net === 'fine')) return <div className="drv-empty"><LoadingSpinner /></div>;
  if (day) return <div className="drv-empty"><strong>No route yet</strong>It shows up here by itself.</div>;
  return (
    <div className="drv-empty">
      <strong>{net === 'gone' ? 'No net' : 'That did not work'}</strong>
      {net === 'gone' ? 'Your route comes as soon as there is one.' : problem}
      <button type="button" className="drv-go" onClick={() => void sync()}>Try again</button>
    </div>
  );
}

/** The time, fresh enough to say "late". */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const SEEN = 'homer-driver-chat-seen';

/** The talk about this route. Looks every minute, and every 8 seconds while it is open. */
function useChat(routeId: string | null, open: boolean, userId: string | undefined) {
  const { messages, fetchMessages, sendMessage } = useMessagesStore();
  const [seen, setSeen] = useState(() => localStorage.getItem(SEEN) ?? '');
  const newest = messages.filter((m) => m.senderId !== userId).at(-1)?.createdAt ?? '';

  useEffect(() => {
    if (!routeId) return;
    const look = () => { if (document.visibilityState === 'visible') fetchMessages(routeId).catch(() => undefined); };
    look();
    const timer = setInterval(look, open ? 8_000 : 60_000);
    return () => clearInterval(timer);
  }, [routeId, open, fetchMessages]);

  if (open && newest > seen) {
    localStorage.setItem(SEEN, newest);
    setSeen(newest);
  }
  return {
    messages: messages.map((m) => ({ id: m.id, mine: m.senderId === userId, body: m.body, at: m.createdAt })),
    unread: newest > seen,
    send: (body: string) => sendMessage({ routeId: routeId ?? undefined, body }),
  };
}

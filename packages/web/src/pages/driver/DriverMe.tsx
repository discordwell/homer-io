import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { ThemeModeSelector } from '../../components/ThemeToggle.js';
import { useAuthStore } from '../../stores/auth.js';
import { useDriverStore } from '../../stores/driver.js';

type Status = 'available' | 'on_route' | 'on_break' | 'offline';
const WORDS: Record<Status, string> = { available: 'Ready', on_route: 'On the road', on_break: 'On a break', offline: 'Off work' };

export function DriverMe({ driving, onSignOut }: { driving: boolean; onSignOut: () => void }) {
  const user = useAuthStore((s) => s.user);
  const unsent = useDriverStore((s) => s.deeds.filter((d) => !d.sent).length);
  const located = useDriverStore((s) => s.position !== null);
  const [status, setStatus] = useState<Status | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api.get<{ status: Status }>('/driver/profile').then((p) => setStatus(p.status), () => undefined);
  }, [driving]);

  async function change(to: 'available' | 'on_break' | 'offline') {
    const was = status;
    setStatus(to);
    setFailed(false);
    try { await api.patch('/driver/status', { status: to }); } catch { setStatus(was); setFailed(true); }
  }

  return (
    <div className="drv-me">
      <h1>{user?.name}</h1>
      <p>{user?.email}</p>

      {driving
        ? <p className="drv-me-row">The office sees your van <strong>{located ? 'Yes' : 'No, location is off'}</strong></p>
        : status && (
          <div className="drv-switch" role="group" aria-label="Your status">
            {(['available', 'on_break', 'offline'] as const).map((s) => (
              <button key={s} type="button" aria-pressed={status === s} onClick={() => void change(s)}>{WORDS[s]}</button>
            ))}
          </div>
        )}
      {failed && <p className="drv-chat-failed" role="alert">No net. Try again later.</p>}

      <div className="drv-me-theme"><span>Screen</span><ThemeModeSelector /></div>

      {leaving && <p role="alert">{unsent === 1 ? '1 stop is' : `${unsent} stops are`} not sent yet. {unsent === 1 ? 'It stays' : 'They stay'} on this phone until you sign in here again.</p>}
      <button type="button" className="drv-go quiet" onClick={() => unsent && !leaving ? setLeaving(true) : onSignOut()}>
        {leaving ? 'Sign out anyway' : 'Sign out'}
      </button>
    </div>
  );
}

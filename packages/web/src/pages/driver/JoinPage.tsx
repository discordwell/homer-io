import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { AuthResponse } from '@homer-io/shared';
import { api, NoNetError } from '../../api/client.js';
import { LoadingSpinner } from '../../components/LoadingSpinner.js';
import { useAuthStore } from '../../stores/auth.js';
import '../../components/driver/driver.css';

/** A driver opens the link from the office and is in, without a password. */
export function JoinPage() {
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const setAuth = useAuthStore((s) => s.setAuth);
  const [who, setWho] = useState<{ driver: string; shop: string } | null>(null);
  const [problem, setProblem] = useState('');
  const [offline, setOffline] = useState(false);
  const [tries, setTries] = useState(0);
  const path = `/driver/phone/${encodeURIComponent(code)}`;
  const fail = (err: unknown) => {
    setOffline(err instanceof NoNetError);
    setProblem(err instanceof NoNetError ? 'No net here.' : err instanceof Error ? err.message : 'That did not work.');
  };
  const again = () => { setProblem(''); setOffline(false); setTries((n) => n + 1); };

  useEffect(() => { api.get<{ driver: string; shop: string }>(path).then(setWho, fail); }, [path, tries]);
  useEffect(() => {
    if (!offline) return;
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [offline]);

  async function enter() {
    setProblem('');
    try {
      setAuth(await api.post<AuthResponse>(path, {}));
      navigate('/driver', { replace: true });
    } catch (err) { fail(err); }
  }

  return (
    <div className="drv-page">
      <div className="drv">
        <div className="drv-empty">
          {who ? <><strong>Hello {who.driver.split(' ')[0]}</strong>{who.shop} has your route here.</> : !problem && <LoadingSpinner />}
          {problem && <span role="alert">{problem}</span>}
          {who && user && user.name !== who.driver && <span>This signs {user.name} out here.</span>}
          {/* Drivers keep this link and open it every morning; the route is on the phone already. */}
          {offline && user?.role === 'driver' && <button type="button" className="drv-go" onClick={() => navigate('/driver', { replace: true })}>Show my route</button>}
          {offline && <button type="button" className={user?.role === 'driver' ? 'drv-second' : 'drv-go'} onClick={again}>Try again</button>}
          {who && <button type="button" className="drv-go" onClick={() => void enter()}>Show my route</button>}
        </div>
      </div>
    </div>
  );
}

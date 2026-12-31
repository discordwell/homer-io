import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { AuthResponse } from '@homer-io/shared';
import { api } from '../../api/client.js';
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
  const path = `/driver/phone/${encodeURIComponent(code)}`;
  const fail = (err: unknown) => setProblem(err instanceof Error ? err.message : 'That did not work.');

  useEffect(() => { api.get<{ driver: string; shop: string }>(path).then(setWho, fail); }, [path]);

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
          {who && <button type="button" className="drv-go" onClick={() => void enter()}>Show my route</button>}
        </div>
      </div>
    </div>
  );
}

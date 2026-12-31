import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import type { AuthResponse } from '@homer-io/shared';
import { api } from '../api/client.js';
import { LoadingSpinner } from '../components/LoadingSpinner.js';
import { useAuthStore } from '../stores/auth.js';

/**
 * `/enter?as=anna@flowershop.test` opens the sample workspace of that address,
 * as the form on /demo does. Somebody who is signed in stays who they are.
 */
export function EnterPage() {
  const [params] = useSearchParams();
  const email = params.get('as');
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const [error, setError] = useState('');
  const asked = useRef(false);

  useEffect(() => {
    if (!email || asked.current || useAuthStore.getState().isAuthenticated) return;
    asked.current = true;
    api.post<AuthResponse>('/auth/demo-session', { email, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })
      .then((auth) => useAuthStore.getState().setAuth(auth))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'That did not work.'));
  }, [email]);

  if (signedIn) return <Navigate to="/dashboard" replace />;
  if (!email) return <Navigate to="/demo" replace />;
  if (error) {
    return (
      <div className="auth-page"><div className="auth-card">
        <p role="alert">{error}</p>
        <Link to="/demo">Back to the demo</Link>
      </div></div>
    );
  }
  return <LoadingSpinner />;
}

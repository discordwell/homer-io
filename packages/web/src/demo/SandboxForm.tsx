import { useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AuthResponse } from '@homer-io/shared';
import { api } from '../api/client.js';
import { useAuthStore } from '../stores/auth.js';

/** Opens a private workspace with sample orders. The email keeps it for 7 days. */
export function SandboxForm() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function open(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      useAuthStore.getState().setAuth(await api.post<AuthResponse>('/auth/demo-session', { email, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }));
      navigate('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.');
      setBusy(false);
    }
  }

  return (
    <form className="sandbox-form" onSubmit={open}>
      <label htmlFor="sandbox-email">Your email</label>
      <div>
        <input id="sandbox-email" type="email" required maxLength={255} value={email} placeholder="you@company.com"
          onChange={(e) => setEmail(e.target.value)} disabled={busy} />
        <button type="submit" disabled={busy}>{busy ? 'Opening…' : 'Open workspace'}</button>
      </div>
      {error && <p role="alert">{error}</p>}
      <small>Sample orders to try things on. Gone after 7 days.</small>
    </form>
  );
}

export function SandboxDialog() {
  const box = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="demo-own" onClick={() => box.current?.showModal()}>Try it yourself</button>
      <dialog ref={box} className="demo-dialog" onClick={(e) => { if (e.target === box.current) box.current?.close(); }}>
        <h2>Your own workspace</h2>
        <SandboxForm />
        <button type="button" className="demo-dialog-close" aria-label="Close" onClick={() => box.current?.close()}>×</button>
      </dialog>
    </>
  );
}

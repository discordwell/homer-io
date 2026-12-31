import { useEffect, useRef, useState } from 'react';
import { clock } from './work.js';

export interface ChatMessage { id: string; mine: boolean; body: string; at: string }

const QUICK = ['Running late', 'Please call me', 'I cannot find it'];

/** Talk to the office. The common sentences are one tap. */
export function OfficeChat({ messages, waiting, onSend }: { messages: ChatMessage[]; waiting: string[]; onSend: (body: string) => Promise<void> }) {
  const [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'failed'>('idle');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [messages.length, waiting.length]);

  async function send(body: string) {
    if (!body || state === 'sending') return;
    setState('sending');
    try {
      await onSend(body);
      setText('');
      setState('idle');
    } catch {
      setText(body);
      setState('failed');
    }
  }

  return (
    <>
      <div className="drv-chat">
        {messages.length + waiting.length === 0 && <p className="drv-chat-none">The office reads what you write here.</p>}
        {messages.map((m) => (
          <p key={m.id} className={m.mine ? 'mine' : ''}>{m.body}<time>{clock(m.at)}</time></p>
        ))}
        {waiting.map((body, i) => <p key={i} className="mine waits">{body}<time>Goes out with the next net</time></p>)}
        <div ref={end} />
      </div>
      {state === 'failed' && <p className="drv-chat-failed" role="alert">Not sent. Please try again.</p>}
      <div className="drv-quick">
        {QUICK.map((words) => <button key={words} type="button" disabled={state === 'sending'} onClick={() => void send(words)}>{words}</button>)}
      </div>
      <form className="drv-write" onSubmit={(e) => { e.preventDefault(); void send(text.trim()); }}>
        <input className="drv-text" value={text} onChange={(e) => setText(e.target.value)} placeholder="Write to the office" aria-label="Write to the office" maxLength={1000} enterKeyHint="send" />
        <button type="submit" disabled={!text.trim() || state === 'sending'}>Send</button>
      </form>
    </>
  );
}

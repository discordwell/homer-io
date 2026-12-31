import { useRef, useState, type FormEvent } from 'react';
import { answer, suggestions, type Answer } from './ask.js';
import type { Day } from './day.js';
import type { Now } from './now.js';

interface Turn { question: string; answer: Answer; yes?: boolean }

export function AskHomer({ day, now, onPoint, onText }: { day: Day; now: Now; onPoint: (van: string | null) => void; onText: (t: { van: string; count: number }) => void }) {
  const [turn, setTurn] = useState<Turn | null>(null);
  const [words, setWords] = useState('');
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLInputElement>(null);

  function ask(question: string) {
    const a = answer(day, now, question);
    setTurn({ question, answer: a });
    setWords('');
    onPoint(a.van ?? null);
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (words.trim()) ask(words.trim());
  }

  return (
    <div className={`ask ${open ? 'open' : ''}`} onFocus={() => setOpen(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { setOpen(false); setTurn(null); onPoint(null); box.current?.blur(); } }}>
      <form onSubmit={submit}>
        <input ref={box} value={words} onChange={(e) => setWords(e.target.value)} placeholder="Ask Homer" aria-label="Ask Homer" enterKeyHint="send" autoComplete="off" />
        <button type="submit" aria-label="Ask" disabled={!words.trim()}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
        </button>
      </form>
      {(open || turn) && (
        <div className="ask-body" tabIndex={-1}>
          {turn && (
            <div className="ask-turn" aria-live="polite">
              <q>{turn.question}</q>
              <p>{turn.answer.text}</p>
              {turn.answer.offer && (turn.yes
                ? <p className="ask-done">{turn.answer.offer.done}</p>
                : <button type="button" onClick={() => { onText(turn.answer.offer!.texts); setTurn({ ...turn, yes: true }); }}>{turn.answer.offer.label}</button>)}
            </div>
          )}
          {open && <div className="ask-more">{suggestions(day, now).map((s) => <button key={s} type="button" onClick={() => ask(s)}>{s}</button>)}</div>}
        </div>
      )}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { Today } from '@homer-io/shared';
import { api } from '../../api/client.js';
import { useVoice } from '../../hooks/useVoice.js';
import { useAskStore, type Part, type Turn } from '../../stores/ask.js';
import { Icon } from '../icons.js';
import { first } from '../today/words.js';
import { suggestions } from './suggestions.js';
import './ask.css';

/** From this width on the panel stands beside the page instead of over it. */
const BESIDE = '(min-width: 1100px)';

/** Ask and say what should happen, beside the page that shows it. */
export function AskPanel() {
  const { status, open, setOpen } = useAskStore();
  if (!open || !status) return null;
  return (
    <aside className="talk" aria-label="Ask" onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
      {status.answers === 'none' ? <NoKey /> : <Talk />}
    </aside>
  );
}

function Head({ children }: { children?: ReactNode }) {
  const setOpen = useAskStore((s) => s.setOpen);
  return (
    <header className="talk-head">
      <h2>Ask</h2>
      {children}
      <button type="button" className="talk-icon" onClick={() => setOpen(false)} aria-label="Close"><Icon name="close" /></button>
    </header>
  );
}

/** Only the owner gets to see this. */
function NoKey() {
  return (
    <>
      <Head />
      <div className="talk-nokey">
        <h3>Not switched on yet</h3>
        <p>Ask needs a key for a language model. Put one of these into the file <code>.env</code> on your server and start Homer again.</p>
        <pre>ANTHROPIC_API_KEY=…</pre>
        <pre>OPENAI_API_KEY=…</pre>
      </div>
    </>
  );
}

function Talk() {
  const { status, turns, busy, last, send, clear } = useAskStore();
  const [words, setWords] = useState('');
  const [aloud, setAloud] = useState(false);
  const { today, fresh } = useDay();
  const voice = useVoice();
  const navigate = useNavigate();
  const at = useLocation();
  const body = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const prepared = status!.answers === 'prepared';
  const ideas = useMemo(() => (today ? suggestions(today, turns.map((t) => t.question), prepared) : []), [today, turns, prepared]);

  // A keyboard that jumps up would hide the suggestions on a phone.
  useEffect(() => { if (window.matchMedia(BESIDE).matches) box.current?.focus(); }, []);
  useEffect(() => { body.current?.scrollTo({ top: body.current.scrollHeight, behavior: 'smooth' }); }, [turns, ideas]);

  // On the map beside the panel, what the answer is about comes into view by itself.
  const latest = turns.at(-1);
  const view = latest && today ? viewOf(latest, today) : null;
  const shown = useRef('');
  useEffect(() => {
    if (busy || !latest || !today) return;
    // Once for each answer: what changes later must not move the map again.
    const answer = `${latest.id} ${latest.parts.length} ${latest.parts.some((p) => p.is === 'result' && p.undone === 'yes')}`;
    if (shown.current === answer) return;
    shown.current = answer;
    if (view?.map && at.pathname === '/dashboard' && window.matchMedia(BESIDE).matches) navigate(view.to);
  }, [busy, latest, today, view, at.pathname, navigate]);

  const said = !busy && latest?.parts.filter((p) => p.is === 'text').at(-1)?.text;
  const spoken = useRef(said);
  const { speak } = voice;
  useEffect(() => {
    if (!aloud || !said || spoken.current === said) return;
    spoken.current = said;
    void speak(said);
  }, [aloud, said, speak]);

  function ask(question: string) {
    setWords('');
    void send(question);
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (words.trim() && !busy) ask(words.trim());
  }
  async function talkInstead() {
    if (!voice.isRecording) { voice.startRecording(); return; }
    const heard = await voice.stopRecording();
    if (heard) ask(heard);
  }

  return (
    <>
      <Head>
        {status!.voice && voice.supported && (
          <button type="button" className="talk-icon" aria-pressed={aloud} onClick={() => setAloud(!aloud)} aria-label="Read answers aloud"><Icon name="loud" /></button>
        )}
        {turns.length > 0 && <button type="button" className="talk-clear" onClick={clear}>Clear</button>}
      </Head>

      <div className="talk-body" ref={body} data-busy={busy || undefined} data-empty={turns.length === 0 || undefined}>
        {turns.length === 0 && (
          <div className="talk-start">
            {last && <LastChange summary={last.summary} id={last.id} />}
            <h3>What do you need?</h3>
            <Ideas list={ideas} onPick={ask} />
          </div>
        )}
        <div aria-live="polite">
          {turns.map((turn) => <TurnView key={turn.id} turn={turn} busy={busy && turn === latest} view={today && turn === latest && !busy ? view : null} />)}
        </div>
        {turns.length > 0 && fresh && !latest?.parts.some((p) => p.is === 'card' && p.state === 'open') && <Ideas list={ideas} onPick={ask} small />}
      </div>

      <footer className="talk-foot">
        {voice.error && <p className="talk-trouble">{voice.error}</p>}
        <form onSubmit={submit}>
          <input ref={box} value={words} onChange={(e) => setWords(e.target.value)} disabled={voice.isRecording}
            placeholder={voice.isRecording ? 'Listening' : voice.isTranscribing ? 'One moment' : 'Ask, or say what to do'} aria-label="Ask, or say what to do" enterKeyHint="send" autoComplete="off" />
          {status!.voice && voice.supported && !words && (
            <button type="button" className="talk-mic" data-on={voice.isRecording || undefined} disabled={busy || voice.isTranscribing} onClick={() => void talkInstead()} aria-label={voice.isRecording ? 'Done talking' : 'Talk'}><Icon name="speak" /></button>
          )}
          <button type="submit" className="talk-send" aria-label="Ask" disabled={busy || !words.trim()}><Icon name="send" /></button>
        </form>
        {prepared && <p className="talk-note">Demo: prepared answers, from this shop’s real day</p>}
      </footer>
    </>
  );
}

/** The day for the suggestions, asked for again after each answer and each undo. `fresh` once it knows of the last one. */
function useDay(): { today: Today | null; fresh: boolean } {
  const [known, setKnown] = useState<{ today: Today; after: string } | null>(null);
  const busy = useAskStore((s) => s.busy);
  const after = useAskStore((s) => `${s.turns.length} ${s.turns.flatMap((t) => t.parts).filter((p) => p.is === 'result').map((p) => p.undone === 'yes').join()}`);
  useEffect(() => {
    if (busy) return;
    let gone = false;
    api.get<Today>('/dashboard/today').then((today) => { if (!gone) setKnown({ today, after }); }, () => {});
    return () => { gone = true; };
  }, [busy, after]);
  return { today: known?.today ?? null, fresh: !busy && known?.after === after };
}

interface View { to: string; text: string; map: boolean }

/** The page that shows what an answer is about. */
function viewOf({ parts }: Turn, today: Today): View | null {
  const van = (id?: string) => today.vans.find((v) => v.id === id && v.round);
  const one = (v: Today['vans'][number] | undefined): View | null => (v ? { to: `/dashboard?van=${v.id}`, text: `Show ${first(v.name)} on the map`, map: true } : null);
  const done = parts.filter((p) => p.is === 'result' && p.ok).at(-1) as Extract<Part, { is: 'result' }> | undefined;
  if (done && !done.undone) {
    if (done.tool === 'auto_dispatch') return { to: '/dashboard/dispatch', text: 'Show the plan', map: false };
    if (done.tool === 'optimize_route') return one(today.vans.find((v) => v.round?.id === done.input.routeId));
    if (['send_out', 'take_driver_off', 'move_stops'].includes(done.tool)) return { to: '/dashboard', text: 'Show the map', map: true };
    return null;
  }
  if (done) return { to: '/dashboard', text: 'Show the map', map: true };
  const looked = parts.filter((p) => p.is === 'step' && p.tool === 'find_driver').at(-1) as Extract<Part, { is: 'step' }> | undefined;
  const name = String(looked?.input.search ?? '').toLowerCase();
  const found = name ? today.vans.filter((v) => v.name.toLowerCase().includes(name)) : [];
  return found.length === 1 ? one(van(found[0].id)) : null;
}

function Ideas({ list, onPick, small }: { list: string[]; onPick: (question: string) => void; small?: boolean }) {
  return (
    <ul className="talk-ideas" data-small={small || undefined}>
      {list.map((idea) => <li key={idea}><button type="button" onClick={() => onPick(idea)}>{idea}</button></li>)}
    </ul>
  );
}

function LastChange({ id, summary }: { id: string; summary: string }) {
  const undo = useAskStore((s) => s.undo);
  return <p className="talk-result" data-ok><Icon name="check" size={18} /><span>{summary}</span><button type="button" className="talk-undo" onClick={() => void undo(id)}>Undo</button></p>;
}

const small = (s: string) => s[0].toLowerCase() + s.slice(1);

function TurnView({ turn, busy, view }: { turn: Turn; busy: boolean; view: View | null }) {
  const at = useLocation();
  const navigate = useNavigate();
  const setOpen = useAskStore((s) => s.setOpen);
  const steps = turn.parts.filter((p) => p.is === 'step');
  const working = steps.find((p) => p.state === 'busy');
  // What was said about a change is not true any more once it is undone.
  const undone = turn.parts.findIndex((p) => p.is === 'result' && p.undone === 'yes');
  const parts = undone < 0 ? turn.parts : turn.parts.slice(0, undone + 1);
  const seen = view && `${at.pathname}${at.search}` === view.to && window.matchMedia(BESIDE).matches;
  return (
    <section className="talk-turn">
      <p className="talk-question">{turn.question}</p>
      {working || (busy && steps.length === 0)
        ? <p className="talk-step" data-busy><i />{working?.words ?? 'One moment'}</p>
        : steps.length > 0 && <p className="talk-step">{steps.map((s, i) => (i ? small(s.words) : s.words)).join(', ')}</p>}
      {parts.map((part, i) => <PartView key={i} part={part} busy={busy} question={turn.question} />)}
      {view && !seen && (
        <button type="button" className="talk-view" onClick={() => { navigate(view.to); if (!window.matchMedia(BESIDE).matches) setOpen(false); }}>{view.text}<Icon name="forward" size={16} /></button>
      )}
    </section>
  );
}

function PartView({ part, busy, question }: { part: Part; busy: boolean; question: string }) {
  const { decide, undo, send } = useAskStore();
  switch (part.is) {
    case 'step': return null;
    case 'text': return <p className="talk-answer">{part.text.split('\n').filter(Boolean).map((line, i) => <span key={i}>{withPhones(line)}</span>)}</p>;
    case 'card': return part.state === 'open' ? (
      <div className="talk-card" role="group" aria-label={part.card.title}>
        <strong>{part.card.title}</strong>
        <ul>{part.card.lines.map((line) => <li key={line}>{line}</li>)}</ul>
        {part.card.warning && <p className="talk-warning"><Icon name="careful" size={18} />{part.card.warning}</p>}
        <div>
          <button type="button" className="no" onClick={() => void decide(false)}>Not now</button>
          <button type="button" className="yes" disabled={busy} onClick={() => void decide(true)}>{part.card.yes}</button>
        </div>
      </div>
    ) : part.state === 'no' ? <p className="talk-no">Not done: {part.card.title}</p> : null;
    case 'result': return (
      <p className="talk-result" data-ok={part.ok || undefined} data-undone={part.undone === 'yes' || undefined}>
        <Icon name={part.undone === 'yes' ? 'again' : part.ok ? 'check' : 'careful'} size={18} />
        <span>{part.undone === 'yes' ? <>Undone: {part.text}</> : part.text}{part.note && <em>{part.note}</em>}</span>
        {part.undo && part.undone !== 'yes' && <button type="button" className="talk-undo" disabled={part.undone === 'busy'} onClick={() => void undo(part.undo!)}>Undo</button>}
      </p>
    );
    case 'trouble': return <p className="talk-trouble">{part.text} {!busy && <button type="button" onClick={() => void send(question)}>Ask again</button>}</p>;
  }
}

const PHONE = /(\(\d{3}\) \d{3}-\d{4}|\+\d[\d ()-]{7,}\d)/;

/** Numbers can be tapped to call. */
function withPhones(text: string): ReactNode[] {
  return text.split(PHONE).map((bit, i) => (i % 2 ? <a key={i} href={`tel:${bit.replace(/[^\d+]/g, '')}`}>{bit}</a> : bit));
}

import { useMemo, useState, type FormEvent } from 'react';
import type { DeliveryPlace, TrackingData, TrackingWish } from '@homer-io/shared';
import { useThemeStore } from '../../stores/theme.js';
import { shopStyle } from './shop-colors.js';
import { PLACES, say, sayTodo, sayWho } from './words.js';
import { EmptyLot, Street } from './Street.js';
import { Icon } from './Things.js';
import { TrackingMap } from './TrackingMap.js';
import './tracking.css';

export interface TrackingViewProps {
  data: TrackingData;
  /** The time now on the server's clock, in milliseconds. */
  now: number;
  onWish: (wish: TrackingWish) => Promise<void>;
  onThanks: (text: string) => Promise<void>;
  /** Set while the page cannot reach the server: when it last could. */
  lostSince?: string;
  /** Text comes first: the map waits until the page says so. */
  mapReady?: boolean;
}

/** The page a customer opens from a text message. Everything comes by props, so the demo shows the same page. */
export function TrackingView({ data, now, onWish, onThanks, lostSince, mapReady = true }: TrackingViewProps) {
  const theme = useThemeStore((s) => s.resolved);
  const style = useMemo(() => shopStyle(data.shop.color, theme), [data.shop.color, theme]);
  const { state, shop, gift } = data;
  const words = say(data, now);
  const van = 'van' in state ? state.van : null;
  // Nothing on this page answers "so when?", only the shop can.
  const askShop = state.is === 'cancelled' || (state.is === 'planned' && data.late);

  return (
    <div className="tk" style={style} data-state={state.is}>
      <div className="tk-sky">
        <header className="tk-shop">
          {shop.logoUrl && <img src={shop.logoUrl} alt="" />}
          <b>{shop.name}</b>
          {shop.phone && <a className="tk-call" href={telephone(shop.phone)}><Icon name="phone" />Call</a>}
        </header>
        <div className="tk-when" aria-live="polite">
          <h1>{words.title}</h1>
          <p>{words.line}</p>
        </div>
        <Street data={data} />
      </div>

      <div className="tk-rest">
        <div className="tk-facts">
          {state.is === 'missed' && <WhatNow data={data} onWish={onWish} />}
          <section className="tk-who">
            <h2>{sayWho(data)}</h2>
            {data.street && <p><Icon name="pin" />{data.street}</p>}
          </section>
          {data.todo.length > 0 && (
            <ul className="tk-todo">
              {data.todo.map((todo) => <li key={todo.kind}><Icon name={todo.kind} />{sayTodo(todo)}</li>)}
            </ul>
          )}
          {askShop && shop.phone && <a className="tk-go" href={telephone(shop.phone)}>Call {shop.name}</a>}
          {data.canWrite && state.is !== 'missed' && <Note data={data} onWish={onWish} />}
          {state.is === 'delivered' && <Thanks data={data} onThanks={onThanks} />}
        </div>
        {van && (mapReady
          ? <TrackingMap data={data} van={van} way={state.is === 'next' ? state.way : null} color={style['--tk-shop']} ink={style['--tk-on-shop']} />
          : <div className="tk-map" />)}
        {state.is === 'delivered' && (gift?.message || state.photos[0]) && (
          <div className="tk-arrived">
            {gift?.message && <GiftCard message={gift.message} from={gift.from} />}
            {state.photos[0] && <img className="tk-photo" src={state.photos[0]} alt="Photo of the delivery" />}
          </div>
        )}
      </div>

      <footer className="tk-foot">Delivery page by Homer</footer>
      {lostSince && <p className="tk-lost" role="status">No connection. Last update {lostSince}.</p>}
    </div>
  );
}

const telephone = (phone: string) => `tel:${phone.replace(/[^+\d]/g, '')}`;

/** For a link that leads to no delivery, and for a server that does not answer. */
export function TrackingNothing({ kind, onRetry }: { kind: 'unknown' | 'down'; onRetry?: () => void }) {
  const theme = useThemeStore((s) => s.resolved);
  const unknown = kind === 'unknown';
  return (
    <div className="tk" style={shopStyle(null, theme)} data-state={kind}>
      <div className="tk-sky">
        <div className="tk-when">
          <h1>{unknown ? 'No delivery here' : 'No answer'}</h1>
          <p>{unknown ? 'Open the link in your text message again, or ask the shop that sent it.' : 'This page could not load. It changes nothing about your delivery.'}</p>
        </div>
        <EmptyLot />
      </div>
      <div className="tk-rest">{onRetry && <div className="tk-facts"><button type="button" className="tk-go" onClick={onRetry}>Try again</button></div>}</div>
      <footer className="tk-foot">Delivery page by Homer</footer>
    </div>
  );
}

function GiftCard({ message, from }: { message: string; from: string | null }) {
  return (
    <section className="tk-gift" aria-label={from ? `A card from ${from}` : 'A card for you'}>
      <div className="tk-card" data-long={message.length > 180 || undefined}>
        <p>{message}</p>
        {from && !message.includes(from) && <p className="tk-from">{from}</p>}
      </div>
      <svg className="tk-envelope" viewBox="0 0 340 74" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 0 L170 46 L340 0 V74 H0Z" fill="var(--tk-shop)" />
        <path d="M0 74 L150 34 M340 74 L190 34" stroke="var(--tk-on-shop)" strokeOpacity=".25" strokeWidth="1.5" fill="none" />
      </svg>
    </section>
  );
}

/** Sends once, says when it did not work, and keeps what was typed. */
function useSend<T>(send: (value: T) => Promise<void>, done?: () => void) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const run = async (value: T) => {
    setState('busy');
    try {
      await send(value);
      setState('idle');
      done?.();
    } catch {
      setState('failed');
    }
  };
  return { busy: state === 'busy', failed: state === 'failed', run };
}

const Failed = () => <p className="tk-failed" role="alert">That did not go through. Please try again.</p>;

function Places({ places, value, onChange }: { places: DeliveryPlace[]; value: DeliveryPlace | null; onChange: (place: DeliveryPlace | null) => void }) {
  return (
    <div className="tk-places">
      {places.map((place) => (
        <button key={place} type="button" aria-pressed={value === place} onClick={() => onChange(value === place ? null : place)}>
          {PLACES[place]}{value === place && <Icon name="check" />}
        </button>
      ))}
    </div>
  );
}

function Note({ data, onWish }: { data: TrackingData; onWish: (wish: TrackingWish) => Promise<void> }) {
  const { wish, places, driver } = data;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ place: wish.place, note: wish.note ?? '' });
  const { busy, failed, run } = useSend(onWish, () => setOpen(false));
  const who = driver ?? 'the driver';
  const said = [wish.place && `${PLACES[wish.place]}.`, wish.note].filter(Boolean).join(' ');

  const start = () => { setDraft({ place: wish.place, note: wish.note ?? '' }); setOpen(true); };
  const submit = (e: FormEvent) => { e.preventDefault(); void run(draft); };

  if (!open) {
    return said ? (
      <section className="tk-said">
        <h3>Your note for {who}</h3>
        <p>{said}</p>
        <button type="button" className="tk-link" onClick={start}>Change it</button>
      </section>
    ) : <button type="button" className="tk-open" onClick={start}><Icon name="pen" />Leave a note for {who}</button>;
  }
  return (
    <form className="tk-form" onSubmit={submit}>
      <h3>A note for {who}</h3>
      {places.length > 0 && <Places places={places} value={draft.place} onChange={(place) => setDraft({ ...draft, place })} />}
      <label>
        <span>Gate code, bell, where to park</span>
        <textarea rows={2} maxLength={200} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
      </label>
      {failed && <Failed />}
      <div className="tk-buttons">
        <button type="submit" className="tk-go" disabled={busy}>{busy ? 'Saving' : 'Save'}</button>
        <button type="button" className="tk-link" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

function WhatNow({ data, onWish }: { data: TrackingData; onWish: (wish: TrackingWish) => Promise<void> }) {
  const { wish, places, shop } = data;
  const [changing, setChanging] = useState(false);
  // Nobody found the door, so the only useful answer is where it is.
  const lost = data.state.is === 'missed' && data.state.why === 'wrong_address';
  const only = lost ? 'again' : places.length === 1 ? places[0] : null;
  const [draft, setDraft] = useState({ place: wish.place ?? only, note: wish.note ?? '' });
  const { busy, failed, run } = useSend(onWish, () => setChanging(false));

  if (wish.place && !changing) {
    return (
      <section className="tk-said">
        <h3>{shop.name} knows what you want</h3>
        <p>{PLACES[wish.place]}. {wish.note}</p>
        <button type="button" className="tk-link" onClick={() => setChanging(true)}>Change it</button>
      </section>
    );
  }
  return (
    <form className="tk-form" onSubmit={(e) => { e.preventDefault(); void run(draft); }}>
      <h3>{lost ? 'Where should we come?' : only ? 'We will come again' : 'What should we do?'}</h3>
      {!only && <Places places={places} value={draft.place} onChange={(place) => setDraft({ ...draft, place })} />}
      {draft.place && (
        <>
          <label>
            <span>{lost ? 'The right address, and when you are there' : { again: 'When are you there?', neighbor: 'Which neighbor?', door: 'Gate code, bell, a good spot' }[draft.place]}</span>
            <textarea rows={2} maxLength={200} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
          </label>
          {failed && <Failed />}
          <div className="tk-buttons"><button type="submit" className="tk-go" disabled={busy}>{busy ? 'Sending' : 'Send'}</button></div>
        </>
      )}
    </form>
  );
}

function Thanks({ data, onThanks }: { data: TrackingData; onThanks: (text: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const { busy, failed, run } = useSend(onThanks);
  const who = data.driver ?? data.shop.name;

  if (data.thanks) {
    return <section className="tk-said"><h3>You thanked {who}</h3><p>{data.thanks}</p></section>;
  }
  if (!open) return <button type="button" className="tk-open" onClick={() => setOpen(true)}><Icon name="pen" />Say thanks to {who}</button>;
  return (
    <form className="tk-form" onSubmit={(e) => { e.preventDefault(); void run(text.trim() || 'Thank you!'); }}>
      <label>
        <h3>Thank {who}</h3>
        <textarea rows={2} maxLength={300} placeholder="Thank you!" value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {failed && <Failed />}
      <div className="tk-buttons">
        <button type="submit" className="tk-go" disabled={busy}>{busy ? 'Sending' : 'Send'}</button>
        <button type="button" className="tk-link" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

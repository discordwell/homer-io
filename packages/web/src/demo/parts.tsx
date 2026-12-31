import type { CSSProperties, ReactNode } from 'react';
import { vanColor } from '../components/map/van-colors.js';
import type { DayOrder, ShopKind } from './day-data.js';
import { clockText, type Day, type Decision } from './day.js';
import type { Now, VanNow } from './now.js';

const SHOP: Record<ShopKind, { label: string; icon: ReactNode }> = {
  flowers: { label: 'Flower shop', icon: <><circle cx="12" cy="8.5" r="2" /><path d="M12 6.5a2.5 2.5 0 1 1 1.9 3.2 2.5 2.5 0 1 1-3.8 0A2.5 2.5 0 1 1 12 6.5M12 12v9M12 18c0-2 1.5-3.5 4-3.5 0 2.2-1.5 3.5-4 3.5" /></> },
  furniture: { label: 'Furniture store', icon: <path d="M5 11V8a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v3M3 13a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v5H3zM6 18v2M18 18v2" /> },
  pharmacy: { label: 'Pharmacy', icon: <path d="M12 5v14M5 12h14M9 5h6v4h4v6h-4v4H9v-4H5V9h4z" /> },
};

export function Icon({ children, size = 20 }: { children: ReactNode; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export function ShopTabs({ kinds, kind, onPick }: { kinds: ShopKind[]; kind: ShopKind; onPick: (k: ShopKind) => void }) {
  return (
    <div className="demo-shops" role="tablist" aria-label="Shop">
      {kinds.map((k) => (
        <button key={k} type="button" role="tab" aria-selected={k === kind} onClick={() => onPick(k)}>
          <Icon>{SHOP[k].icon}</Icon><span>{SHOP[k].label}</span>
        </button>
      ))}
    </div>
  );
}

function vanStatus(v: VanNow, now: Now, planned: boolean): string {
  if (!planned) return 'Waiting for the plan';
  const to = v.job && now.orders.get(v.job);
  if (v.state === 'shop') return `${v.total} stops`;
  if (v.state === 'back') return 'Back at the shop';
  if (v.state === 'stuck') return `Standing still, ${Math.round(v.still / 60)} min`;
  if (v.job?.startsWith('meet:')) return v.state === 'door' ? 'Taking over parcels' : 'On the way to meet';
  if (v.state === 'door' && to) return `At ${to.order.name}`;
  if (to) return `${clockText(to.time)} ${to.order.name}`;
  return 'On the way back';
}

export function VanList({ now, planned, picked, onPick }: { now: Now; planned: boolean; picked: string | null; onPick: (id: string) => void }) {
  return (
    <ul className="demo-vans">
      {now.vans.map((v) => {
        const mine = [...now.orders.values()].filter((o) => o.van === v.id).sort((a, b) => a.seq - b.seq);
        const lateBy = Math.round(v.late / 60);
        return (
          <li key={v.id}>
            <button type="button" className={picked === v.id ? 'on' : ''} aria-pressed={picked === v.id} onClick={() => onPick(v.id)}
              style={{ '--van': vanColor(v.index).line, '--van-ink': vanColor(v.index).ink } as CSSProperties}>
              <span className="demo-van-name">{v.name}</span>
              <span className={`demo-van-time ${lateBy > 0 ? 'late' : ''}`}>
                {planned && v.state !== 'back' && (lateBy > 0 ? `${lateBy} min late` : `${v.served}/${v.total}`)}
              </span>
              <span className="demo-van-now">{vanStatus(v, now, planned)}</span>
              <span className="demo-van-stops" aria-hidden="true">
                {mine.map((o) => <i key={o.order.id} className={o.state} />)}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function EventList({ now, orders }: { now: Now; orders: DayOrder[] }) {
  const events = now.t < (now.events[0]?.t ?? Infinity)
    ? [...now.orders.values()].map((o, i) => ({ t: i, kind: 'order' as const, text: `${o.order.item}, ${o.order.name}`, job: o.order.id })).reverse()
    : [...now.events].reverse();
  return (
    <ol className="demo-events" aria-label="What happened">
      {events.slice(0, 12).map((e) => (
        <li key={`${e.kind}${e.t}${e.job ?? ''}`} className={e.kind}>
          <time>{e.kind === 'order' ? '' : clockText(e.t)}</time>
          <span>{e.text}{e.kind === 'delivered' && <small>{orders.find((o) => o.id === e.job)?.item}</small>}</span>
        </li>
      ))}
    </ol>
  );
}

export function DecisionCard({ decision, left, onDecide }: { decision: Decision; left: number; onDecide: (id: Decision['options'][number]['id']) => void }) {
  return (
    <section className="demo-decide" role="alertdialog" aria-label={decision.title}>
      <h2>{decision.title}</h2>
      <p>{decision.text}</p>
      <div>
        {decision.options.map((o, i) => (
          <button key={o.id} type="button" className={i === 0 ? 'best' : ''} onClick={() => onDecide(o.id)}
            style={i === 0 ? { '--left': `${Math.round((1 - left) * 100)}%` } as CSSProperties : undefined}>
            <b>{o.label}</b><span className={o.late ? 'late' : ''}>{o.cost}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function Timeline({ day, t, playing, fast, onPlay, onFast, onSeek }: {
  day: Day; t: number; playing: boolean; fast: boolean; onPlay: () => void; onFast: () => void; onSeek: (t: number) => void;
}) {
  // The hour before the vans leave is short on screen, so it gets a short piece of the bar.
  const road = day.chapters.find((c) => c.id === 'road')!.t;
  const share = (x: number) => (x < road ? 0.1 * ((x - day.begins) / (road - day.begins)) : 0.1 + 0.9 * ((x - road) / (day.ends - road)));
  const back = (s: number) => (s < 0.1 ? day.begins + (s / 0.1) * (road - day.begins) : road + ((s - 0.1) / 0.9) * (day.ends - road));
  const current = day.chapters.filter((c) => c.t <= t + 1).at(-1);
  return (
    <footer className="demo-time">
      <button type="button" className="demo-play" onClick={onPlay} aria-label={playing ? 'Pause' : 'Play'}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
          {playing ? <path d="M7 5h4v14H7zM13 5h4v14h-4z" /> : <path d="M8 5v14l11-7z" />}
        </svg>
      </button>
      <div className="demo-track" style={{ '--at': `${share(t) * 100}%` } as CSSProperties}>
        <input type="range" min={0} max={1000} value={Math.round(share(t) * 1000)} aria-label="Time of day" aria-valuetext={clockText(t)}
          onChange={(e) => onSeek(back(Number(e.target.value) / 1000))} />
        {day.chapters.filter((c) => c.id !== 'plan').map((c) => (
          <button key={c.id} type="button" className={`${c.id} ${c === current || (current?.id === 'plan' && c.id === 'orders') ? 'on' : ''}`} style={{ left: `${share(c.t) * 100}%` }} onClick={() => onSeek(c.t)}>
            <span>{c.label}</span>
          </button>
        ))}
      </div>
      <button type="button" className="demo-fast" aria-pressed={fast} onClick={onFast}>{fast ? '3×' : '1×'}</button>
    </footer>
  );
}

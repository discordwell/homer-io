import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { VanDay } from '@homer-io/shared';
import { moveJob, vanOf, type Plan } from '@homer-io/shared/planning';
import { findStops, fullDay, hoursShown, onlyKnown, quotesFor, reorder, timesOf, type BoardDay, type Quote } from './board.js';
import { FindIcon, UndoIcon } from './icons.js';
import { Lanes } from './Lanes.js';
import { PlanMap } from './PlanMap.js';
import { StopPanel, VanPanel } from './StopPanel.js';
import { TRAY, useStopDrag, type Held } from './useStopDrag.js';
import { VanList } from './VanList.js';
import { clock, costInWords, count, far, headline } from './words.js';
import './plan.css';

export interface PlanBoardProps {
  day: BoardDay;
  /** "Today", or whatever the day is called. */
  title: string;
  /** Seconds on the clock of the day, when it is today. */
  now?: number;
  busy?: 'plan' | 'send' | null;
  /** The plan was changed by hand. */
  onChange: (plan: Plan, pinned: string[]) => void;
  /**
   * Plan what has no van yet and leave the rest on theirs, or `rearrange` all that is neither
   * placed by hand nor sent: see `planAgain`. Without it there are no such buttons.
   */
  onPlan?: (rearrange: boolean) => void;
  onSend?: () => void;
  /** Other hours for one van on this day, or none. */
  onVanDay?: (vanId: string, works: VanDay) => void;
  /** Another promised time for a stop, or none. */
  onPromise?: (jobId: string, window: [from: number, to: number] | null) => void;
  /** Opens an order whose address is not on the map. */
  onPlace?: (orderId: string) => void;
  /** Goes beside the title, such as a switch to another day. */
  extra?: React.ReactNode;
}

const NARROW = 760;
/** From this many vans on, the lanes go beside the map instead of below it, so that all are seen at once. */
const MANY = 10;

/** The day on one screen: a map, one lane per van, and the orders that still need one. */
export function PlanBoard({ day: given, title, now, busy = null, onChange, onPlan, onSend, onVanDay, onPromise, onPlace, extra }: PlanBoardProps) {
  const day = useMemo(() => fullDay(given), [given]);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? 1200 : window.innerWidth));
  const narrow = width <= NARROW;
  const many = day.problem.vans.length >= MANY;
  // The names, the map beside and the margins, as in plan.css.
  const lanesWidth = width - (many ? 176 + Math.round(width * 0.36) + 30 : 216 + 18);
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  const [selected, setSelected] = useState<string | null>(null);
  const [looking, setLooking] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [openVan, setOpenVan] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [past, setPast] = useState<{ plan: Plan; pinned: string[] }[]>([]);
  /** Orders the last planning found no van for; planning again would not either. */
  const [hopeless, setHopeless] = useState('');

  const change = useCallback((plan: Plan, pinned: string[]) => {
    setPast((p) => [...p.slice(-49), { plan: day.plan, pinned: day.pinned }]);
    onChange(plan, pinned);
  }, [day.plan, day.pinned, onChange]);

  const move = useCallback((jobId: string, quote: Quote | null) => {
    setSelected(null);
    setLooking(null);
    if (!quote) change(moveJob(day.plan, jobId, null), day.pinned.filter((id) => id !== jobId));
    else change(quote.plan, [...new Set([...day.pinned, jobId])]);
  }, [change, day.plan, day.pinned]);

  const undo = useCallback(() => {
    const last = past.at(-1);
    if (!last) return;
    setPast(past.slice(0, -1));
    onChange(onlyKnown(day, last.plan), last.pinned);
  }, [past, day, onChange]);

  const base = useMemo(() => timesOf(day.problem, day.plan), [day.problem, day.plan]);
  const hours = useMemo(() => hoursShown(day, base), [day, base]);
  /** What dropping it there would cost; null where nothing would change or it leaves the plan. */
  const quoteOf = useCallback((h: Held): Quote | null => {
    if (h.over === null || h.over === TRAY || !day.stops[h.jobId]) return null;
    const own = vanOf(day.plan, h.jobId);
    if (h.over !== own) return quotesFor(day, h.jobId).get(h.over) ?? null;
    return h.index === undefined ? null : reorder(day, h.jobId, own, h.index);
  }, [day]);

  const { held, hold, start, lanesRef, ghostRef } = useStopDrag({
    vanOf: (id) => vanOf(day.plan, id),
    indexAt: (id, share) => {
      const t = base.find((x) => x.stops.some((s) => s.jobId === id))!;
      const at = hours[0] + share * (hours[1] - hours[0]);
      return t.stops.filter((s) => s.jobId !== id && (s.start + s.leave) / 2 < at).length;
    },
    onDrop: (h) => drop(h),
    onTap: (id) => { setSelected(id); setFocused(id); },
  });

  function drop(h: Held) {
    const own = vanOf(day.plan, h.jobId);
    if (!day.stops[h.jobId] || h.over === null || (h.over === TRAY && own === null)) return;
    if (h.over === TRAY) { move(h.jobId, null); return; }
    const quote = quoteOf(h);
    if (!quote || quote.lacks.length) return;
    if (h.over === own && quote.plan.routes[own].join() === day.plan.routes[own].join()) return;
    move(h.jobId, quote);
  }

  // One stop is in question: held, or looked at in the panel.
  const active = held?.jobId ?? selected;
  const own = active ? vanOf(day.plan, active) : null;
  const quotes = useMemo(() => (active && day.stops[active] ? quotesFor(day, active) : null), [day, active]);
  const over = held ? held.over : looking;
  const place = held?.index;
  const preview = useMemo((): Plan => {
    if (!active || !over) return day.plan;
    if (over === TRAY) return own ? moveJob(day.plan, active, null) : day.plan;
    if (over === own) return place === undefined ? day.plan : reorder(day, active, own, place).plan;
    const quote = quotes?.get(over);
    return quote && !quote.lacks.length ? quote.plan : day.plan;
  }, [day, active, over, own, quotes, place]);
  const times = useMemo(() => timesOf(day.problem, preview), [day.problem, preview]);

  const head = headline(day, base);
  const placed = base.filter((t) => t.stops.length);
  const stops = placed.reduce((n, t) => n + t.stops.length, 0);
  const drafts = placed.filter((t) => !day.sent.includes(t.vanId)).length;
  const left = day.plan.left;
  const canPlan = !!onPlan && left.length > 0 && left.join() !== hopeless;

  const planning = useRef(false);
  function plan(rearrange: boolean) {
    planning.current = true;
    if (stops) setPast((p) => [...p.slice(-49), { plan: day.plan, pinned: day.pinned }]);
    setSelected(null);
    onPlan?.(rearrange);
  }
  function send() {
    // What was done before belongs to the plan the drivers have now.
    setPast([]);
    onSend?.();
  }
  useEffect(() => {
    if (busy || !planning.current) return;
    planning.current = false;
    setHopeless(left.join());
  }, [busy, left]);

  const order = useMemo(() => base.map((t) => t.stops.map((s) => s.jobId)), [base]);
  const tabStop = focused && (order.some((r) => r.includes(focused))) ? focused : order.find((r) => r.length)?.[0] ?? null;

  const matches = useMemo(() => findStops(day, search), [day, search]);
  const found = useMemo(() => (search.trim() ? new Set(matches) : null), [search, matches]);
  function openFound() {
    if (!matches.length) return;
    setSearch('');
    setSelected(matches[0]);
    box.current?.querySelector(`[data-stop="${matches[0]}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  const go = (jobId: string | undefined) => { if (jobId) box.current?.querySelector<HTMLElement>(`[data-stop="${jobId}"]`)?.focus(); };

  /** A stop picked up with the space bar: up and down choose the van, left and right the place in its own route. */
  function carry(e: KeyboardEvent) {
    if (!held || held.by !== 'keys' || e.defaultPrevented) return;
    const targets = [...day.problem.vans.map((v) => v.id), TRAY];
    const from = vanOf(day.plan, held.jobId);
    const done = () => { hold(null); requestAnimationFrame(() => go(held.jobId)); };
    if (e.key === 'Escape') done();
    else if (e.key === 'Enter' || e.key === ' ') { done(); drop(held); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const at = targets.indexOf(held.over ?? TRAY);
      const next = targets[(at + (e.key === 'ArrowDown' ? 1 : -1) + targets.length) % targets.length];
      hold({ ...held, over: next, index: undefined });
      lanesRef.current?.querySelector(`[data-lane="${next}"]`)?.scrollIntoView({ block: 'nearest' });
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && from) {
      const route = day.plan.routes[from];
      const at = held.over === from && held.index !== undefined ? held.index : route.indexOf(held.jobId);
      hold({ ...held, over: from, index: Math.max(0, Math.min(route.length - 1, at + (e.key === 'ArrowRight' ? 1 : -1))) });
    } else return;
    e.preventDefault();
  }
  // On the window: while it is carried, the stop leaves its lane and the keyboard focus with it.
  const carrying = useRef(carry);
  useEffect(() => { carrying.current = carry; });
  const byKeys = held?.by === 'keys';
  useEffect(() => {
    if (!byKeys) return;
    const listen = (e: KeyboardEvent) => carrying.current(e);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, [byKeys]);

  function keys(e: React.KeyboardEvent) {
    if (byKeys || e.target instanceof HTMLInputElement) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && past.length) { e.preventDefault(); undo(); return; }
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-stop]')?.dataset.stop;
    if (!id) return;
    if (e.key === ' ') { e.preventDefault(); setSelected(null); hold({ jobId: id, by: 'keys', over: vanOf(day.plan, id) ?? TRAY }); return; }
    if (e.key === 'Enter') { e.preventDefault(); setSelected(id); return; }
    const row = order.findIndex((r) => r.includes(id));
    if (row < 0) return;
    const col = order[row].indexOf(id);
    if (e.key === 'ArrowRight') { e.preventDefault(); go(order[row][col + 1]); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(order[row][col - 1]); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const by = e.key === 'ArrowDown' ? 1 : -1;
      let r = row + by;
      while (order[r] && !order[r].length) r += by;
      if (order[r]) go(order[r][Math.min(col, order[r].length - 1)]);
    }
  }

  const openLane = useCallback((v: string) => { setSelected(null); setOpenVan((o) => (o === v ? null : v)); }, []);

  const said = (() => {
    if (!held || held.by !== 'keys') return '';
    const name = day.stops[held.jobId].name;
    if (held.over === TRAY || held.over === null) return `${name}: no van`;
    const quote = quoteOf(held);
    const cost = quote ? costInWords(quote, day.units) : null;
    return `${name} to ${day.vans[held.over].name}: ${cost ? cost.bad || cost.drive : 'on this van now'}`;
  })();
  const heldCost = held && held.over && held.over !== TRAY ? quoteOf(held) : null;
  const ghost = held && day.stops[held.jobId];
  const words = heldCost ? costInWords(heldCost, day.units) : null;

  const main = busy === 'plan' ? <button type="button" className="pb-main" disabled><span className="pb-spin" />Planning</button>
    : canPlan ? <button type="button" className="pb-main" onClick={() => plan(false)} disabled={!day.problem.vans.length}>{stops ? `Plan ${left.length} more` : 'Plan the day'}</button>
      : drafts && onSend ? <button type="button" className="pb-main" onClick={send} disabled={!!busy}>{busy === 'send' ? <><span className="pb-spin" />Sending</> : `Send out ${count(drafts, 'route')}`}</button>
        : null;

  return (
    <div className="pb" ref={box} data-narrow={narrow || undefined} data-holding={held ? held.by : undefined} data-finding={!!found || undefined} data-many={many || undefined} data-some={(!many && day.problem.vans.length > 5) || undefined} onKeyDown={keys}>
      <header className="pb-head">
        <div className="pb-say">
          <div className="pb-title">
            <p>{title}</p>{extra}
            {stops + left.length > 0 && (
              <label className="pb-find">
                <FindIcon />
                <input type="search" value={search} placeholder="Find a customer" aria-label="Find a customer by name or street" enterKeyHint="go"
                  onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') openFound(); if (e.key === 'Escape') setSearch(''); }} />
                {found && <span aria-live="polite">{matches.length || 'Nobody'}</span>}
              </label>
            )}
          </div>
          <h1 className="pb-headline" data-tone={head.tone === 'good' && day.lost.length > 0 ? undefined : head.tone}>{head.text}</h1>
          <p className="pb-sum">
            {stops > 0 && <><span>{count(stops, 'stop')}</span><span>{count(placed.length, 'van')}</span>
              <span>back by {clock(Math.max(...placed.map((t) => t.back)))}</span><span>{far(placed.reduce((n, t) => n + t.driveMeters, 0), day.units)}</span></>}
            {stops === 0 && left.length > 0 && <span>{count(day.problem.vans.length, 'van')} free</span>}
            {!day.streets && <span className="pb-warn">Drive times are rough: no street data</span>}
          </p>
        </div>
        <div className="pb-actions">
          {past.length > 0 && !busy && <button type="button" className="pb-quiet pb-undo" onClick={undo} aria-label="Undo"><UndoIcon /><span>Undo</span></button>}
          {onPlan && drafts > 0 && !busy && !canPlan && <button type="button" className="pb-quiet" onClick={() => plan(true)}>Tidy up</button>}
          {onSend && canPlan && drafts > 0 && !busy && <button type="button" className="pb-quiet" onClick={send}>Send out {count(drafts, 'route')}</button>}
          {main}
          {onSend && !main && stops > 0 && <span className="pb-allsent">All sent</span>}
        </div>
      </header>

      {day.lost.length > 0 && (
        <p className="pb-lost" role="status">
          {count(day.lost.length, 'order')} cannot be planned, the address is not on the map:
          {day.lost.slice(0, 6).map((o) => <button key={o.id} type="button" onClick={() => onPlace?.(o.id)}>{o.name}</button>)}
          {day.lost.length > 6 && ` and ${day.lost.length - 6} more`}
        </p>
      )}

      <div className="pb-body" ref={lanesRef}>
        <div className="pb-map">
          <PlanMap day={day} shown={preview} times={times} active={active} found={found} focusVan={openVan ?? hovered} zoomVan={narrow ? openVan : null} selected={narrow ? null : selected}
            onStop={(id) => setSelected(id)} />
          {selected && quotes && day.stops[selected] && (
            <>
              {narrow && <div className="pb-shade" onClick={() => setSelected(null)} />}
              <StopPanel key={selected} day={day} times={base} jobId={selected} ownVan={own} quotes={quotes} onPreview={setLooking}
                onMove={(v) => move(selected, v === null ? null : quotes.get(v)!)}
                onShift={(by) => { const id = selected; const at = day.plan.routes[own!].indexOf(id); const q = reorder(day, id, own!, at + by); change(q.plan, [...new Set([...day.pinned, id])]); }}
                onPromise={onPromise && ((w) => onPromise(selected, w))}
                onClose={() => { setSelected(null); setLooking(null); }} />
            </>
          )}
          {!narrow && !selected && !held && openVan && base.some((t) => t.vanId === openVan) && (
            <VanPanel key={openVan} day={day} time={base.find((t) => t.vanId === openVan)!} onStop={setSelected}
              onDay={onVanDay && ((works) => { if (works === 'off') setOpenVan(null); onVanDay(openVan, works); })} onClose={() => setOpenVan(null)} />
          )}
          {held && own && left.length === 0 && <div className="pb-tray pb-away" data-lane={TRAY} data-over={held.over === TRAY || undefined}>Take off the plan</div>}
        </div>

        {left.length > 0 && (
          <section className="pb-tray" data-lane={TRAY} data-over={held?.over === TRAY || undefined} aria-label="Orders without a van">
            <h3>{held && own ? 'Take off the plan' : `${count(left.length, 'order')} without a van`}</h3>
            <div className="pb-chips">
              {left.map((id) => (
                <button key={id} type="button" className="pb-chip" data-stop={id} data-on={selected === id || undefined} data-held={held?.jobId === id || undefined}
                  data-urgent={day.stops[id].urgent || undefined} data-dim={(found && !found.has(id)) || undefined} onPointerDown={(e) => start(e, id)}>{day.stops[id].name}</button>
              ))}
            </div>
          </section>
        )}

        {narrow
          ? <VanList day={day} times={base} hours={hours} open={openVan} onOpen={setOpenVan} onStop={setSelected} onVanDay={onVanDay} found={found} />
          : <Lanes day={day} times={times} hours={hours} held={held} quotes={held ? quotes : null} ownVan={held ? own : null} selected={selected} found={found} tabStop={tabStop} now={now} width={lanesWidth}
              onHover={setHovered} onStopDown={start} onStopFocus={setFocused} onVan={openLane} />}

        <footer className="pb-foot">
          {day.off.length > 0 && <span>Not working {day.off.map((d) => <button key={d.id} type="button" onClick={() => onVanDay?.(d.id, 'usual')} title="Works after all" aria-label={`${d.name} works after all`}>{d.name}</button>)}</span>}
          {day.more > 0 && <span className="pb-warn">{day.more} more orders wait for another day</span>}
          {!narrow && stops > 0 && (
            <span className="pb-legend" aria-hidden="true">
              <i className="pb-stop" data-promised /> Promised time <i className="pb-stop" /> Any time <i className="pb-wait" /> Waiting
            </span>
          )}
        </footer>
      </div>

      {ghost && held.by === 'pointer' && (
        <div className="pb-ghost" ref={ghostRef} aria-hidden="true">
          <div>
            <b>{ghost.name}</b>
            <span>{held.over === TRAY ? 'No van' : words ? <>{words.bad && <em>{words.bad}</em>}{words.bad && words.drive && ', '}{words.drive}</> : held.over ? 'On this van now' : 'Drop on a van'}</span>
          </div>
        </div>
      )}
      <div className="pb-said" aria-live="assertive">{said}</div>
    </div>
  );
}

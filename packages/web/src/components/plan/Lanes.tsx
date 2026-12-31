import { memo, useState } from 'react';
import type { DayBoard, PlanJob, StopCard, VanCard, VanTiming } from '@homer-io/shared/planning';
import { vanColor } from '../map/van-colors.js';
import type { FullDay, Quote } from './board.js';
import { PinIcon, SentIcon } from './icons.js';
import type { Held } from './useStopDrag.js';
import { clock, clockShort, costInWords, count, hourName, span, tooMuch } from './words.js';

interface LanesProps {
  day: FullDay;
  /** The timing to draw, with the held stop where it would go. */
  times: VanTiming[];
  hours: [from: number, to: number];
  held: Held | null;
  quotes: Map<string, Quote> | null;
  /** The van the held stop is on now. */
  ownVan: string | null;
  selected: string | null;
  tabStop: string | null;
  now?: number;
  /** Width of the time axis in pixels, which says how much of a stop can be written. */
  width: number;
  onHover: (vanId: string | null) => void;
  onStopDown: (e: React.PointerEvent, jobId: string) => void;
  onStopFocus: (jobId: string) => void;
  onVan: (vanId: string) => void;
}

/** A stop is as wide as its time at the door, and wider if there is room for its number. */
const BEAD = 21;
const NUMBER = 15;

const share = (t: number, [from, to]: [number, number]) => ((t - from) / (to - from)) * 100;

/** One lane per van on a common time axis. */
export function Lanes({ day, times, hours, held, quotes, ownVan, selected, tabStop, now, width, onHover, onStopDown, onStopFocus, onVan }: LanesProps) {
  const length = hours[1] - hours[0];
  const step = length <= 4 * 3600 ? 1800 : length <= 14 * 3600 ? 3600 : 7200;
  const first = Math.ceil(hours[0] / step);
  const ticks = Array.from({ length: Math.floor(hours[1] / step) - first + 1 }, (_, i) => (first + i) * step);
  const pinned = new Set(day.pinned);
  return (
    <div className="pb-lanes" data-scroll onPointerLeave={() => onHover(null)}><div className="pb-lanes-in">
      <div className="pb-axis" aria-hidden="true">
        <div className="pb-axis-track">
          {ticks.filter((t) => share(t, hours) < 96).map((t) => <span key={t} style={{ left: `${share(t, hours)}%` }}>{t % 3600 ? clockShort(t) : hourName(t)}</span>)}
        </div>
      </div>
      <div className="pb-grid" aria-hidden="true">
        {ticks.map((t) => <i key={t} style={{ left: `${share(t, hours)}%` }} />)}
        {day.workday[1] < hours[1] && <i className="pb-after" style={{ left: `${share(day.workday[1], hours)}%` }} />}
        {now !== undefined && now > hours[0] && now < hours[1] && <i className="pb-now" style={{ left: `${share(now, hours)}%` }} />}
      </div>
      {day.problem.vans.map((v, i) => {
        const t = times[i];
        const has = (id: string | null | undefined) => (id && t.stops.some((s) => s.jobId === id) ? id : null);
        return (
          <Lane key={v.id} id={v.id} index={i} card={day.vans[v.id]} time={t} hours={hours} width={width} units={day.units} cards={day.stops} jobs={day.problem.jobs}
            shift={v.shift[0]} sent={day.sent.includes(v.id)} selected={has(selected)} tabStop={has(tabStop)} heldStop={has(held?.jobId)}
            pins={t.stops.filter((s) => pinned.has(s.jobId)).map((s) => s.jobId).join()}
            asking={!!held} over={held?.over === v.id} own={ownVan === v.id} quote={quotes?.get(v.id)}
            onHover={onHover} onStopDown={onStopDown} onStopFocus={onStopFocus} onVan={onVan} />
        );
      })}
    </div></div>
  );
}

interface LaneProps {
  id: string;
  index: number;
  card: VanCard;
  time: VanTiming;
  hours: [number, number];
  width: number;
  units: DayBoard['units'];
  cards: Record<string, StopCard>;
  jobs: PlanJob[];
  shift: number;
  sent: boolean;
  selected: string | null;
  tabStop: string | null;
  heldStop: string | null;
  pins: string;
  asking: boolean;
  over: boolean;
  own: boolean;
  quote?: Quote;
  onHover: (vanId: string | null) => void;
  onStopDown: (e: React.PointerEvent, jobId: string) => void;
  onStopFocus: (jobId: string) => void;
  onVan: (vanId: string) => void;
}

const Lane = memo(function Lane({ id, index, card, time, hours, width, units, cards, jobs, shift, sent, selected, tabStop, heldStop, pins, asking, over, own, quote, onHover, onStopDown, onStopFocus, onVan }: LaneProps) {
  const color = vanColor(card.color);
  const [pointed, setPointed] = useState<string | null>(null);
  const at = (t: number) => `${share(t, hours)}%`;
  const wide = (s: number) => `${(s / (hours[1] - hours[0])) * 100}%`;
  const used = time.stops.length > 0;
  const cost = quote && costInWords(quote, units);
  const promised = new Map(jobs.map((j) => [j.id, j.window]));
  const shownWindow = promised.get(heldStop ?? selected ?? pointed ?? '');
  const tip = !asking && pointed ? time.stops.find((s) => s.jobId === pointed) : undefined;
  const px = width / (hours[1] - hours[0]);
  const bead = (n: number) => {
    const s = time.stops[n];
    const next = time.stops[n + 1];
    return Math.max((s.leave - s.start) * px, Math.min(BEAD, next ? (next.start - s.start) * px - 2 : BEAD), 3);
  };
  return (
    <div className="pb-lane" data-lane={id} data-over={over || undefined} data-own={(asking && own) || undefined} data-best={(asking && quote?.best) || undefined} data-cannot={(asking && !!quote?.lacks.length) || undefined}
      data-empty={!used || undefined} role="group" aria-label={`${card.name}, ${count(time.stops.length, 'stop')}`}
      style={{ '--van': color.line, '--ink': color.ink } as React.CSSProperties} onPointerEnter={() => onHover(id)}>
      <button type="button" className="pb-van" onClick={() => onVan(id)}>
        <span className="pb-swatch" />
        <span className="pb-van-text">
          <b>{card.name}{sent && !asking && <span className="pb-sent" title="The driver sees this route"><SentIcon /></span>}</b>
          {asking && cost ? (
            <span className="pb-cost">
              {cost.bad && <em>{cost.bad}</em>}
              {!cost.bad && <span>{cost.drive}</span>}
            </span>
          ) : asking && own ? <span className="pb-meta">On this van now</span> : (
            <span className="pb-meta">
              {!used && (card.out ? `Back at ${clock(shift)}` : 'Free')}
              {used && time.lateStops === 0 && time.over.length === 0 && time.overtime < 300 && `${count(time.stops.length, 'stop')}, back ${clock(time.back)}`}
              {time.lateStops > 0 && <em>{count(time.lateStops, 'customer')} late</em>}
              {time.lateStops === 0 && time.over.length > 0 && <em>{tooMuch(time.over)}</em>}
              {time.lateStops === 0 && time.over.length === 0 && time.overtime >= 300 && <em>{span(time.overtime)} overtime</em>}
            </span>
          )}
        </span>
        {asking && quote?.best && <span className="pb-best">Best</span>}
      </button>
      <div className="pb-track" data-track>
        {card.out && <span className="pb-out" style={{ left: 0, width: at(shift) }}>On the road</span>}
        {used && <span className="pb-line" style={{ left: at(time.depart), width: wide(time.back - time.depart) }} />}
        {shownWindow && <span className="pb-window" style={{ left: at(Math.max(hours[0], shownWindow[0])), width: wide(Math.min(hours[1], shownWindow[1]) - Math.max(hours[0], shownWindow[0])) }} />}
        {tip && (
          <span className="pb-tip" style={{ left: at(tip.start) }} data-low={index < 2 || undefined}>
            {time.stops.indexOf(tip) + 1}. <b>{cards[tip.jobId].name}</b> {clock(tip.start)}
            {shownWindow && <i>promised {clockShort(shownWindow[0])} – {clock(shownWindow[1])}</i>}
            {tip.late > 0 && <em>{span(tip.late)} late</em>}
          </span>
        )}
        {time.stops.map((s, i) => {
          const c = cards[s.jobId];
          return (
            <span key={s.jobId}>
              {s.start - s.arrive > 60 && <span className="pb-wait" style={{ left: at(s.arrive), width: wide(s.start - s.arrive) }} />}
              <button type="button" className="pb-stop" data-stop={s.jobId} tabIndex={tabStop === s.jobId ? 0 : -1}
                data-late={s.late > 0 || undefined} data-promised={!!promised.get(s.jobId) || undefined} data-on={selected === s.jobId || undefined} data-held={heldStop === s.jobId || undefined}
                aria-label={`${i + 1}, ${c.name}, ${clock(s.start)}${s.late > 0 ? `, ${span(s.late)} late` : ''}`} 
                style={{ left: at(s.start), width: bead(i) }}
                onPointerDown={(e) => onStopDown(e, s.jobId)} onPointerEnter={() => setPointed(s.jobId)} onPointerLeave={() => setPointed(null)}
                onFocus={() => { onStopFocus(s.jobId); setPointed(s.jobId); }} onBlur={() => setPointed(null)}>
                {bead(i) >= NUMBER && i + 1}
                {pins.includes(s.jobId) && <span className="pb-pin"><PinIcon /></span>}
              </button>
            </span>
          );
        })}
      </div>
    </div>
  );
});

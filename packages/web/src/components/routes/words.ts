import type { RouteLine } from '@homer-io/shared';
import { many } from '../today/words.js';

const DAY_MS = 864e5;
const noon = (date: string) => Date.parse(`${date}T12:00:00Z`);

/** "Today", "Tomorrow", "Yesterday", "Monday, December 28". */
export function dayName(date: string, today: string): string {
  const away = Math.round((noon(date) - noon(today)) / DAY_MS);
  if (Math.abs(away) <= 1) return ['Yesterday', 'Today', 'Tomorrow'][away + 1];
  return new Date(noon(date)).toLocaleDateString([], { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', ...(date.slice(0, 4) !== today.slice(0, 4) && { year: 'numeric' }) });
}

/** What became of the stops: "13 delivered, 1 came back". */
export const outcome = (r: Pick<RouteLine, 'delivered' | 'cameBack'>) => [r.delivered && `${r.delivered} delivered`, r.cameBack && `${r.cameBack} came back`].filter(Boolean).join(', ');

/** How far a route is, in the words of the board and of Today. */
export function stateInWords(r: RouteLine): string {
  switch (r.state) {
    case 'draft': return 'Not sent out yet';
    case 'sent': return 'Sent, not left yet';
    case 'out': return `On the road, ${outcome(r) || 'nothing delivered yet'}`;
    case 'done': return outcome(r) || 'Done';
    case 'off': return 'Called off';
  }
}

/** A day in one line. */
export function daySummary(routes: RouteLine[]): string {
  const sum = (pick: (r: RouteLine) => number) => routes.reduce((n, r) => n + pick(r), 0);
  const drafts = routes.filter((r) => r.state === 'draft').length;
  const [stops, delivered, cameBack] = [sum((r) => r.stops), sum((r) => r.delivered), sum((r) => r.cameBack)];
  return [
    many(routes.length, 'route'), stops > delivered + cameBack && many(stops, 'stop'), outcome({ delivered, cameBack }),
    drafts && (drafts === routes.length ? 'not sent out yet' : `${drafts} not sent out yet`),
  ].filter(Boolean).join(', ');
}

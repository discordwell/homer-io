import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { RouteDays, RouteLine } from '@homer-io/shared';
import { api } from '../api/client.js';
import { Icon } from '../components/icons.js';
import { LoadingSpinner } from '../components/LoadingSpinner.js';
import { vanColor } from '../components/map/van-colors.js';
import { far } from '../components/plan/words.js';
import { dayName, daySummary, stateInWords } from '../components/routes/words.js';
import { ShopZone, many, useBetween, useClock } from '../components/today/words.js';
import '../components/today/today.css';
import '../components/routes/routes.css';

/** Every day with its routes, the newest first. A day opens. */
export function RoutesPage() {
  const [list, setList] = useState<RouteDays | null>(null);
  const [failed, setFailed] = useState('');
  // The open day is in the address, so that the way back from a route finds it open.
  const [params, setParams] = useSearchParams();
  const open = params.get('day') ?? list?.today;

  const load = useCallback((before?: string | null) => api.get<RouteDays>(`/routes/days${before ? `?before=${before}` : ''}`).then(
    (next) => { setList((old) => (before && old ? { ...next, days: [...old.days, ...next.days] } : next)); setFailed(''); },
    (err) => setFailed(err instanceof Error ? err.message : 'That did not work'),
  ), []);
  useEffect(() => { void load(); }, [load]);

  if (!list) return failed ? <div className="days-none"><p>{failed}</p><button type="button" className="today-go" onClick={() => void load()}>Try again</button></div> : <LoadingSpinner />;
  if (!list.days.length) return <div className="days-none"><p>No routes yet.</p><Link className="today-go" to="/dashboard/dispatch">Plan the day</Link></div>;

  return (
    <ShopZone value={list.timezone}>
      <div className="days">
        <h1>Routes</h1>
        <ol>
          {list.days.map(({ date, routes }) => (
            <li key={date}>
              <button type="button" className="day-head" aria-expanded={open === date} onClick={() => setParams({ day: open === date ? '' : date }, { replace: true })}>
                <span><strong>{dayName(date, list.today)}</strong><small>{daySummary(routes)}</small></span>
                <Icon name="forward" />
              </button>
              {open === date && <ul>{routes.map((r) => <li key={r.id}><DayRoute route={r} units={list.units} /></li>)}</ul>}
            </li>
          ))}
        </ol>
        {list.before && <button type="button" className="days-more" onClick={() => void load(list.before)}>Earlier days</button>}
      </div>
    </ShopZone>
  );
}

function DayRoute({ route, units }: { route: RouteLine; units: RouteDays['units'] }) {
  const clock = useClock();
  const between = useBetween();
  const { driver, from, to } = route;
  return (
    <Link className="day-route" to={`/dashboard/routes/${route.id}`} style={{ '--van': driver ? vanColor(driver.color).line : 'var(--border-strong)' } as React.CSSProperties}>
      <i />
      <b>{driver?.name ?? 'No driver'}</b>
      <span>{stateInWords(route)}</span>
      <span>{many(route.stops, 'stop')}, {far(route.meters, units)}</span>
      <span>{from && (to ? between(from, to) : clock(from))}</span>
    </Link>
  );
}

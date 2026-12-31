import type { DeliveryPlace, TrackingData, TrackingThing, TrackingTodo } from '@homer-io/shared';

/** What the page says first. A line break in it is meant. */
export interface Words {
  title: string;
  line: string;
}

const MINUTE = 60_000;

const THING: Record<TrackingThing, { name: string; yours: string; here: string }> = {
  flowers: { name: 'Flowers', yours: 'your flowers', here: 'Your flowers are here' },
  gift: { name: 'A surprise', yours: 'a surprise', here: 'Your surprise is here' },
  furniture: { name: 'Furniture', yours: 'your furniture', here: 'Your furniture is here' },
  food: { name: 'Food', yours: 'your food', here: 'Your food is here' },
  groceries: { name: 'Groceries', yours: 'your groceries', here: 'Your groceries are here' },
  package: { name: 'A package', yours: 'your package', here: 'Your package is here' },
};

export function say(data: TrackingData, now: number): Words {
  const { state, late, timezone, driver } = data;
  const clock = (iso: string) => timeOf(iso, timezone);
  switch (state.is) {
    case 'received':
      return { title: data.thing === 'gift' ? 'A surprise is coming' : 'We have your order', line: 'You will see the time here as soon as it is planned.' };
    case 'planned': {
      if (late) return { title: 'Running late', line: `We promised it ${dayOf(late.promisedBy, now, timezone) === 'Today' ? 'by' : `for ${new Date(late.promisedBy).toLocaleDateString('en-US', { timeZone: timezone, weekday: 'long' })},`} ${timeOf(late.promisedBy, timezone, true)}. We do not have a new time yet.` };
      const day = dayOf(state.day, now, timezone);
      return {
        title: state.window ? `${day},\n${spanOf(state.window, timezone)}` : day,
        line: state.window ? 'Once the van leaves, you can follow it here.' : 'You will see the time here once the van leaves.',
      };
    }
    case 'on_way': {
      const stops = state.stopsBefore === 1 ? '1 stop before yours' : `${state.stopsBefore} stops before yours`;
      return {
        title: state.window ? spanOf(state.window, timezone, false) : 'On its way',
        line: late ? `${stops}.\nLater than the ${clock(late.promisedBy)} we promised, sorry.` : stops,
      };
    }
    case 'next': {
      if (!state.eta) return { title: 'You are next', line: `${driver ?? 'The van'} is on the way to you` };
      const minutes = Math.round((Date.parse(state.eta) - now) / MINUTE);
      const around = `You are next, around ${clock(state.eta)}`;
      return {
        title: minutes < 1 ? 'Any minute now' : lengthOf(minutes),
        line: late ? `${around}.\nLater than the ${clock(late.promisedBy)} we promised, sorry.` : around,
      };
    }
    case 'arriving':
      return { title: 'Arriving now', line: `Look out for ${driver ?? 'the van'}` };
    case 'delivered': {
      const how = state.left === 'door' ? 'Left at the door' : state.left === 'neighbor' ? 'Left with a neighbor'
        : state.takenBy ? `Handed to ${state.takenBy}` : 'Delivered';
      return { title: THING[data.thing].here, line: state.at ? `${how} ${whenOf(state.at, now, timezone)}` : how };
    }
    case 'missed': {
      const title = { not_home: 'We missed you', no_access: 'We could not get in', wrong_address: 'We could not find you', other: 'It did not work out' }[state.why];
      return { title, line: state.at ? `${driver ?? 'The driver'} was there ${whenOf(state.at, now, timezone)}` : 'We were there today' };
    }
    case 'cancelled':
      return { title: 'This one is not coming', line: `It went back to ${data.shop.name}.` };
  }
}

/** Who comes with what, for whom. */
export function sayWho({ driver, state, thing, recipient, gift }: TrackingData): string {
  const from = gift?.from && state.is !== 'delivered' ? ` from ${gift.from}` : '';
  const coming = state.is === 'on_way' || state.is === 'next' || state.is === 'arriving';
  return coming && driver ? `${driver} brings ${THING[thing].yours}${from}` : `${THING[thing].name}${from} for ${recipient}`;
}

export function sayTodo(todo: TrackingTodo): string {
  switch (todo.kind) {
    case 'sign': return 'Somebody has to be there to sign';
    case 'id': return 'Have your ID ready';
    case 'pay': return todo.amount ? `Have $${todo.amount} ready` : 'Have your payment ready';
    case 'make_room': return `Clear the way. ${todo.people > 1 ? `${todo.people} people carry it in` : 'We carry it in'}${todo.assembly ? ' and put it together' : ''}.`;
    case 'old_piece': return 'Have the old piece ready to go';
  }
}

export const PLACES: Record<DeliveryPlace, string> = {
  door: 'Leave it at the door',
  neighbor: 'Leave it with a neighbor',
  again: 'Come again another time',
};

function lengthOf(minutes: number): string {
  if (minutes < 60) return minutes === 1 ? '1 minute' : `${minutes} minutes`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} hr${rest ? ` ${rest} min` : ''}`;
}

/** "2:20", with "PM" only where the day is not plain from the rest. */
export function timeOf(iso: string, timeZone: string, half = false): string {
  const text = new Date(iso).toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).replace(/\u202f/g, ' ');
  const [time, part] = text.split(' ');
  return half ? `${time.replace(':00', '')} ${part}` : time;
}

function spanOf({ from, to }: { from: string; to: string }, timeZone: string, half = true): string {
  if (!half) return `${timeOf(from, timeZone)} to ${timeOf(to, timeZone)}`;
  const [a, b] = [timeOf(from, timeZone, true), timeOf(to, timeZone, true)];
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)} to ${b}` : `${a} to ${b}`;
}

function dayOf(iso: string, now: number, timeZone: string): string {
  const key = (t: number) => new Date(t).toLocaleDateString('en-CA', { timeZone });
  const day = key(Date.parse(iso));
  if (day === key(now)) return 'Today';
  if (day === key(now + 24 * 60 * MINUTE)) return 'Tomorrow';
  return new Date(iso).toLocaleDateString('en-US', { timeZone, weekday: 'long', month: 'long', day: 'numeric' });
}

function whenOf(iso: string, now: number, timeZone: string): string {
  const day = dayOf(iso, now, timeZone);
  return `${day === 'Today' ? '' : `on ${day} `}at ${timeOf(iso, timeZone, true)}`;
}

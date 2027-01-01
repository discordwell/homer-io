export { orderStatusEnum, stateWord } from '@homer-io/shared';

const time = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** "Today, by 10:00 AM", "Tomorrow, 2:00 PM to 4:00 PM", "Any time". */
export function promiseWords(start: string | null, end: string | null, now = new Date()): string {
  if (!start || !end) return 'Any time';
  const [from, to] = [new Date(start), new Date(end)];
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  // 11 PM to 1 AM belongs to the evening it starts in.
  const day = sameDay(from, now) ? 'Today' : sameDay(from, tomorrow) ? 'Tomorrow' : from.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const allDay = from.getHours() === 0 && from.getMinutes() === 0;
  return allDay ? `${day}, by ${time(to)}` : `${day}, ${time(from)} to ${time(to)}`;
}

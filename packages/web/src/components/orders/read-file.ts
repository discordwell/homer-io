/** Reads the columns of a file the way people name them, and says which it did not use. */
type Row = Record<string, string>;

/** What the server takes, and what a column for it may be called. Compared without case, spaces and signs. */
const NAMES: Record<string, string[]> = {
  name: ['name', 'recipient', 'recipientname', 'customer', 'customername', 'contact', 'to', 'fullname'],
  phone: ['phone', 'phonenumber', 'tel', 'telephone', 'mobile', 'cell', 'recipientphone'],
  email: ['email', 'emailaddress', 'mail', 'recipientemail'],
  street: ['street', 'address', 'streetaddress', 'address1', 'addressline1', 'deliveryaddress'],
  city: ['city', 'town'],
  state: ['state', 'province', 'region'],
  zip: ['zip', 'zipcode', 'postcode', 'postalcode'],
  country: ['country'],
  latitude: ['latitude', 'lat'],
  longitude: ['longitude', 'lng', 'lon', 'long'],
  packages: ['packages', 'parcels', 'pieces', 'boxes', 'items', 'quantity', 'qty', 'count'],
  notes: ['notes', 'note', 'comment', 'comments', 'instructions', 'deliverynotes', 'deliveryinstructions', 'drivernote'],
  priority: ['priority'],
  weight: ['weight', 'kg', 'lbs'],
  service_duration: ['serviceduration', 'duration', 'stopduration', 'jobtime', 'servicetime', 'minutes'],
  external_id: ['externalid', 'orderid', 'order', 'ordernumber', 'orderno', 'id', 'reference', 'jobid', 'taskid'],
  gift_message: ['giftmessage', 'cardmessage', 'card', 'cardtext', 'message'],
  sender_name: ['sender', 'sendername', 'giftfrom'],
  day: ['date', 'day', 'deliverydate', 'deliveryday'],
  time_window_start: ['timewindowstart', 'after', 'from', 'earliest', 'notbefore', 'deliveryafter', 'deliverafter', 'twfrom', 'start'],
  time_window_end: ['timewindowend', 'by', 'until', 'before', 'latest', 'deliverby', 'deliverybefore', 'deliverbefore', 'dueby', 'due', 'twto', 'end'],
};
const BY_NAME = new Map(Object.entries(NAMES).flatMap(([field, names]) => names.map((n) => [n, field] as const)));
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** "3pm", "15:30", "10:30 AM", or a full date and time. */
export function readTime(text: string, day: Date): Date | null {
  const t = /^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/i.exec(text.trim());
  if (t) {
    const half = t[3]?.toLowerCase();
    const hour = half ? (Number(t[1]) % 12) + (half === 'pm' ? 12 : 0) : Number(t[1]);
    if (hour > 23 || Number(t[2] ?? 0) > 59) return null;
    const d = new Date(day);
    d.setHours(hour, Number(t[2] ?? 0), 0, 0);
    return d;
  }
  const full = new Date(text);
  return Number.isNaN(full.getTime()) ? null : full;
}

function readDay(text: string | undefined, now: Date): Date {
  // A bare date is that day here, not midnight in London.
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text?.trim() ?? '');
  const day = iso ? new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])) : text ? new Date(text) : new Date(now);
  return Number.isNaN(day.getTime()) ? new Date(now) : day;
}

export interface FileOrders { rows: Row[]; unused: string[]; /** What every order needs and this file has no column for. */ missing: string[] }

export function readOrders(raw: Row[], now = new Date()): FileOrders {
  const headers = Object.keys(raw[0] ?? {});
  const used = new Map<string, string>();
  for (const header of headers) {
    const field = BY_NAME.get(plain(header));
    if (field && ![...used.values()].includes(field)) used.set(header, field);
  }
  const rows = raw.map((r) => {
    const row: Row = {};
    for (const [header, field] of used) if (r[header]?.trim()) row[field] = r[header].trim();
    const day = readDay(row.day, now);
    const until = row.time_window_end ? readTime(row.time_window_end, day) : null;
    const from = row.time_window_start ? readTime(row.time_window_start, day) : null;
    delete row.day; delete row.time_window_start; delete row.time_window_end;
    if (until) {
      row.time_window_end = until.toISOString();
      const start = from ?? new Date(until.getFullYear(), until.getMonth(), until.getDate());
      row.time_window_start = start.toISOString();
    }
    return row;
  });
  return { rows, unused: headers.filter((h) => h && !used.has(h)), missing: ['name', 'street', 'city'].filter((f) => ![...used.values()].includes(f)) };
}

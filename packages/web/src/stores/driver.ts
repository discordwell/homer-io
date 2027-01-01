import { create } from 'zustand';
import type { DriverDay, DriverRoute, DriverStop, LngLatPair } from '@homer-io/shared';
import { api, ApiError, NoNetError } from '../api/client.js';
import { endStop, isToday, NEW_WORK, pickRoute, startRoute, type StopEnd, type Work } from '../components/driver/work.js';
import { NO_DISK, openDisk, type Deed, type Disk, type Kept } from './driver-disk.js';

/** How long a finished stop waits before it is sent, so that a slip of the thumb can be undone. */
const UNDO_MS = 15_000;
const POLL_MS = 60_000;

export interface Fix { at: LngLatPair; time: number }

interface DriverState extends Omit<Kept, 'work'> {
  /** What the phone kept has been read. */
  ready: boolean;
  work: Work;
  deeds: Deed[];
  /**
   * `gone`: nobody answers. `trouble`: the server answers, but cannot take it
   * now. `caught up`: what was saved has just been sent.
   */
  net: 'fine' | 'gone' | 'trouble' | 'caught up';
  /** What the server said when it could not give us the day. */
  problem: string | null;
  position: Fix | null;

  setWork: (work: Work) => void;
  start: (routeId: string) => void;
  end: (route: DriverRoute, stop: DriverStop, end: StopEnd) => void;
  undo: () => void;
  /** A message to the office, for when there is a net again. */
  say: (routeId: string, body: string) => void;
  goTo: (routeId: string) => void;
  /** Before signing out: addresses leave the phone, what is not sent yet stays. */
  forgetDay: () => void;
  forgetRefused: () => void;
  setPosition: (position: Fix | null) => void;
}

let disk: Disk | null = null;
/** The work as it was before the last stop ended, for undo. */
let before: Work | null = null;

export const useDriverStore = create<DriverState>()((set, get) => {
  const nextId = () => Math.max(Date.now(), (get().deeds.at(-1)?.id ?? 0) + 1);

  return {
    ready: false, day: null, dayAt: 0, routeId: null, work: NEW_WORK, refused: [], deeds: [],
    net: 'fine', problem: null, position: null,

    setWork: (work) => void keep({ work }),
    start: (routeId) => {
      void keep({ routeId, work: NEW_WORK }, { put: [{ id: nextId(), at: new Date().toISOString(), notBefore: 0, sent: false, kind: 'start', routeId }] });
      void navigator.storage?.persist?.();
      void sync();
    },
    end: (route, stop, end) => {
      before = get().work;
      const { position } = get();
      void keep({ routeId: route.id, work: { ...NEW_WORK, ended: { stopId: stop.id, end } } }, {
        put: [{
          id: nextId(), at: new Date().toISOString(), notBefore: Date.now() + UNDO_MS, sent: false,
          kind: 'stop', routeId: route.id, stopId: stop.id, street: stop.street, signer: stop.name, end,
          where: position && Date.now() - position.time < 5 * 60_000 ? position.at : null,
        }],
      });
      schedule();
    },
    undo: () => {
      const last = get().deeds.at(-1);
      if (last?.kind !== 'stop' || last.sent || last.notBefore < Date.now()) return;
      void keep({ work: before ?? { ...NEW_WORK, stopId: last.stopId } }, { drop: [last.id] });
    },
    say: (routeId, body) => {
      void keep({}, { put: [{ id: nextId(), at: new Date().toISOString(), notBefore: 0, sent: false, kind: 'say', routeId, body }] });
      schedule();
    },
    goTo: (routeId) => void keep({ routeId, work: NEW_WORK }),
    forgetDay: () => void keep({ day: null, dayAt: 0, routeId: null, work: NEW_WORK }),
    forgetRefused: () => void keep({ refused: [] }),
    setPosition: (position) => set({ position }),
  };
});

/** Shows a change and keeps it on the phone. */
async function keep(what: Partial<Kept>, { put = [], drop = [] }: { put?: Deed[]; drop?: number[] } = {}): Promise<void> {
  const { work, ...rest } = what;
  useDriverStore.setState((s) => ({
    ...rest, ...(work && { work }),
    deeds: [...s.deeds.filter((d) => !drop.includes(d.id) && !put.some((p) => p.id === d.id)), ...put].sort((a, b) => a.id - b.id),
  }));
  await disk?.save(what, { put, drop }).catch(() => undefined); // storage full: the open page still has it
}

/** The day with everything done on this phone, whether the office knows it yet or not. */
export function shownDay(day: DriverDay, deeds: Deed[]): DriverDay {
  return {
    routes: day.routes.map((route) => deeds.filter((d) => d.routeId === route.id).reduce(
      (r, d) => d.kind === 'start' ? startRoute(r, d.at) : d.kind === 'stop' ? endStop(r, d.stopId, d.end, d.at) : r, route)),
  };
}

export function shownRoute(s: Pick<DriverState, 'day' | 'deeds' | 'routeId'>, now: number): { route: DriverRoute | null; next: DriverRoute | null } {
  if (!s.day) return { route: null, next: null };
  const day = shownDay(s.day, s.deeds);
  const route = pickRoute(day, s.routeId, now);
  return { route, next: day.routes.find((r) => r.state === 'planned' && r.id !== route?.id) ?? null };
}

/** The stop that can still be taken back: the last thing done, for a quarter of a minute. */
export function undoable(deeds: Deed[], now: number): Extract<Deed, { kind: 'stop' }> | null {
  const last = deeds.at(-1);
  return last?.kind === 'stop' && !last.sent && last.notBefore > now ? last : null;
}

/** The one quiet line about the net. Nothing when all is well. */
export function netLine(s: Pick<DriverState, 'net' | 'deeds' | 'day' | 'dayAt'>, now: number): string | null {
  const saved = s.deeds.filter((d) => !d.sent).length;
  switch (s.net) {
    case 'gone': {
      if (saved) return `No net. ${saved} saved, carry on.`;
      const old = s.day && !isToday(new Date(s.dayAt).toISOString(), now);
      return old ? `No net. Route from ${new Date(s.dayAt).toLocaleDateString([], { weekday: 'long' })}.` : 'No net.';
    }
    case 'trouble': return saved ? `${saved} saved. Sending soon.` : null;
    case 'caught up': return 'All sent.';
    case 'fine': return null;
  }
}

// ---- Sending ----

let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | null = null;
let again = false;
let failures = 0;

/**
 * Sends what was done, oldest first, and then asks for the day. One round at a
 * time: an answer about the day asked for before a stop was sent would show
 * that stop as open again. A deed leaves the phone together with the arrival
 * of a day that was asked for after it was sent.
 */
export function sync(): Promise<void> {
  if (running) { again = true; return running; }
  clearTimeout(timer);
  running = round().finally(() => {
    running = null;
    if (again) { again = false; void sync(); } else schedule();
  });
  return running;
}

async function round() {
  const { getState: get, setState: set } = useDriverStore;
  const mine = disk;
  if (!mine) return;
  try {
    for (;;) {
      const deed = get().deeds.find((d) => !d.sent);
      if (!deed || deed.notBefore > Date.now()) break;
      let refused = get().refused;
      try {
        await send(deed);
      } catch (err) {
        if (!isRefusal(err)) throw err;
        refused = [...refused, deed.kind === 'stop' ? deed.street : deed.kind === 'say' ? `“${deed.body}”` : 'Start'];
      }
      if (mine !== disk) return;
      await keep({ refused }, { put: [{ ...deed, sent: true }] });
      failures = 0;
    }
    const told = get().deeds.filter((d) => d.sent).map((d) => d.id);
    const day = await api.get<DriverDay>('/driver/today', within(20));
    if (mine !== disk) return;
    failures = 0;
    await keep({ day, dayAt: Date.now() }, { drop: told });
    const owed = get().net === 'gone' || get().net === 'trouble';
    set({ net: owed && told.length ? 'caught up' : 'fine', problem: null });
    if (get().net === 'caught up') setTimeout(() => set((s) => s.net === 'caught up' ? { net: 'fine' } : s), 4_000);
  } catch (err) {
    if (mine !== disk) return;
    failures += 1;
    set({ net: err instanceof NoNetError ? 'gone' : 'trouble', problem: err instanceof Error ? err.message : null });
  }
}

function schedule() {
  clearTimeout(timer);
  if (!disk) return;
  const waiting = useDriverStore.getState().deeds.find((d) => !d.sent);
  const wait = failures ? Math.min(waiting ? 20_000 : POLL_MS, 3_000 * 2 ** (failures - 1)) : waiting ? Math.max(0, waiting.notBefore - Date.now()) + 50 : POLL_MS;
  timer = setTimeout(() => void sync(), wait);
}

const within = (seconds: number): RequestInit => ({ signal: AbortSignal.timeout(seconds * 1000) });

/** The server understood and said no for good. Anything else is worth another try. */
function isRefusal(err: unknown): boolean {
  return err instanceof ApiError && err.status >= 400 && err.status < 500 && ![401, 402, 408, 425, 429].includes(err.status);
}

async function send(deed: Deed): Promise<void> {
  if (deed.kind === 'start') {
    await api.post(`/driver/routes/${deed.routeId}/start`, { startedAt: deed.at }, within(20));
    return;
  }
  if (deed.kind === 'say') {
    await api.post('/messages', { routeId: deed.routeId, body: deed.body }, within(20));
    return;
  }
  const { end, stopId } = deed;
  const signature = end.as === 'delivered' ? end.signature : null;
  const note = end.as === 'delivered' ? end.left : end.reason;
  if (end.photo || signature || (end.as === 'delivered' && end.left)) {
    const upload = async (file: Blob) => {
      const files = [{ data: await toBase64(file), filename: 'proof', contentType: file.type }];
      return (await api.post<{ urls: string[] }>('/pod/upload', { orderId: stopId, files }, within(60))).urls[0];
    };
    await api.post(`/pod/${stopId}`, {
      photoUrls: end.photo ? [await upload(end.photo)] : [],
      signatureUrl: signature ? await upload(signature) : undefined,
      recipientNameSigned: signature ? (end.as === 'delivered' && end.left) || deed.signer : undefined,
      notes: note ?? undefined,
      locationLng: deed.where?.[0], locationLat: deed.where?.[1],
      capturedAt: deed.at,
    }, within(20));
  }
  await api.post(`/routes/${deed.routeId}/stops/${stopId}/complete`, {
    status: end.as, failureReason: end.as === 'failed' ? end.reason : undefined, completedAt: deed.at,
  }, within(20));
}

async function toBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

// ---- Opening ----

/** Reads what the phone kept for this driver and keeps in touch with the office until the returned function is called. */
export function openDriver(userId: string): () => void {
  let closed = false;
  const gone = () => useDriverStore.setState({ net: 'gone' });
  const back = () => { failures = 0; void sync(); };
  const seen = () => { if (document.visibilityState === 'visible') back(); };

  void openDisk(userId).catch(() => NO_DISK).then(async (opened) => {
    const kept = await opened.load();
    if (closed) { opened.close(); return; }
    disk = opened;
    failures = 0;
    useDriverStore.setState({ ...kept, work: kept.work ?? NEW_WORK, ready: true, net: navigator.onLine ? 'fine' : 'gone', problem: null });
    void sync();
  });
  window.addEventListener('offline', gone);
  window.addEventListener('online', back);
  document.addEventListener('visibilitychange', seen);

  return () => {
    closed = true;
    clearTimeout(timer);
    disk?.close();
    disk = null;
    before = null;
    useDriverStore.setState({ ready: false, day: null, deeds: [], work: NEW_WORK, routeId: null, position: null });
    window.removeEventListener('offline', gone);
    window.removeEventListener('online', back);
    document.removeEventListener('visibilitychange', seen);
  };
}

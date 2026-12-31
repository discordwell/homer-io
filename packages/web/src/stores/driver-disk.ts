import type { DriverDay, LngLatPair } from '@homer-io/shared';
import type { StopEnd, Work } from '../components/driver/work.js';

/** Something the driver did that the office does not know yet. */
export type Deed = { /** Grows, so the order of ids is the order of work. */ id: number; at: string; /** Not sent before this moment, so that it can be undone. */ notBefore: number; sent: boolean } & (
  | { kind: 'start'; routeId: string }
  | { kind: 'stop'; routeId: string; stopId: string; street: string; signer: string; end: StopEnd; where: LngLatPair | null }
  | { kind: 'say'; routeId: string; body: string });

export interface Kept {
  day: DriverDay | null;
  /** When the office last told us the day. */
  dayAt: number;
  routeId: string | null;
  work: Work | null;
  /** Streets of stops the office did not take. */
  refused: string[];
}

const NOTHING: Kept = { day: null, dayAt: 0, routeId: null, work: null, refused: [] };

/**
 * What the phone keeps for one driver, in IndexedDB: the day, the work in hand
 * with its photo, and the deeds not yet sent. Each driver has a database of
 * their own, so a shared phone never mixes them up.
 */
export async function openDisk(userId: string) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(`homer-driver-${userId}`, 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore('kept');
      open.result.createObjectStore('deeds', { keyPath: 'id' });
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });

  /** One transaction: everything in it is written, or nothing. */
  function change(work: (kept: IDBObjectStore, deeds: IDBObjectStore) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['kept', 'deeds'], 'readwrite');
      work(tx.objectStore('kept'), tx.objectStore('deeds'));
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  }

  return {
    async load(): Promise<Kept & { deeds: Deed[] }> {
      const tx = db.transaction(['kept', 'deeds']);
      const all = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const kept = tx.objectStore('kept');
      const [names, values, deeds] = await Promise.all([all(kept.getAllKeys()), all(kept.getAll()), all<Deed[]>(tx.objectStore('deeds').getAll())]);
      return { ...NOTHING, ...Object.fromEntries(names.map((name, i) => [name, values[i]])), deeds };
    },
    /** Writes what is given, and changes the deeds in the same step. */
    save: (what: Partial<Kept>, deeds: { put?: Deed[]; drop?: number[] } = {}) => change((kept, store) => {
      for (const [name, value] of Object.entries(what)) kept.put(value, name);
      for (const deed of deeds.put ?? []) store.put(deed);
      for (const id of deeds.drop ?? []) store.delete(id);
    }),
    close: () => db.close(),
  };
}

export type Disk = Awaited<ReturnType<typeof openDisk>>;

/** For a browser that forbids storage: the app works, and forgets when it is closed. */
export const NO_DISK: Disk = {
  load: async () => ({ ...NOTHING, deeds: [] }),
  save: async () => undefined,
  close: () => undefined,
};

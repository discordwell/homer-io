/** One day of work on the driver's phone. The API sends it, the phone keeps it for when there is no net. */
export interface DriverDay {
  routes: DriverRoute[];
}

export interface DriverRoute {
  id: string;
  name: string;
  /** Which of the van colors, so that the driver and the office mean the same line. */
  color: number;
  state: 'planned' | 'running' | 'done';
  /** Planned start. */
  startAt: string | null;
  /** When the driver is expected at the first stop. */
  firstAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  home: LngLatPair | null;
  stops: DriverStop[];
}

export interface DriverStop {
  id: string;
  name: string;
  phone: string | null;
  street: string;
  town: string;
  at: LngLatPair | null;
  /** The promised time, one end or both. */
  from: string | null;
  until: string | null;
  parcels: number;
  /** With its unit: "18 lb". */
  weight: string | null;
  /** What else this stop asks for: "Keep cold", "Collect $24.00". */
  extras: string[];
  note: string | null;
  needsPhoto: boolean;
  needsSignature: boolean;
  state: 'open' | 'delivered' | 'failed';
  doneAt: string | null;
  reason: string | null;
}

/** Longitude, latitude. */
export type LngLatPair = [number, number];

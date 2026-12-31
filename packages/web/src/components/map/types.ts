export type LngLat = [number, number];

export interface MapRoute {
  id: string;
  color: string;
  coords: LngLat[];
  /** Part already driven, drawn faint. */
  done?: boolean;
  /** No street geometry known: drawn dashed. */
  straight?: boolean;
  dim?: boolean;
}

export type StopState = 'open' | 'next' | 'done' | 'failed' | 'waiting';

export interface MapStop {
  id: string;
  at: LngLat;
  /** Van color; `waiting` stops have none. */
  color?: string;
  ink?: string;
  /** Usually the number in the route. */
  label?: string;
  state: StopState;
  title?: string;
  dim?: boolean;
}

export interface MapVan {
  id: string;
  at: LngLat;
  /** Degrees clockwise from north. */
  heading?: number;
  color: string;
  ink?: string;
  name?: string;
  /** Rings the van red. */
  alert?: boolean;
  /** Small text under the name, such as "12 min late". */
  note?: string;
  dim?: boolean;
}

export interface MapPlace {
  id: string;
  at: LngLat;
  kind: 'depot' | 'home';
  label?: string;
}

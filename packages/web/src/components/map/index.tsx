import { lazy, Suspense } from 'react';
import type { HomerMapProps } from './HomerMap.js';

export type { HomerMapHandle, HomerMapProps } from './HomerMap.js';
export type { LngLat, MapPlace, MapRoute, MapStop, MapVan, StopState } from './types.js';

const LazyMap = lazy(() => import('./HomerMap.js'));

/** The one map of the app. Loads the map engine on first use. */
export function MapView(props: HomerMapProps) {
  return (
    <Suspense fallback={<div className="hm" style={{ width: '100%', height: '100%', minHeight: 160 }} />}>
      <LazyMap {...props} />
    </Suspense>
  );
}

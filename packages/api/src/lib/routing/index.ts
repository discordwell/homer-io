/**
 * Unified routing interface with graceful degradation:
 *   OSRM (preferred) → haversine fallback
 *   Google Routes (customer ETAs) → OSRM → haversine fallback
 */

import { getDistanceMatrix } from './osrm.js';
import { computeRouteETAs } from './google-routes.js';
import { haversineDistance, estimateTravelMinutes } from '../geo.js';
import { dwellTimesMinutes } from '@homer-io/shared';
import { config } from '../../config.js';
import { cacheGet, cacheSet } from '../cache.js';
import { logger } from '../logger.js';

// ---- Fallback tracking ----
// Every haversine fallback gets a loud log and a Redis counter so degradation is never silent.

const FALLBACK_COUNTER_KEY = 'routing:haversine_fallbacks';
const FALLBACK_COUNTER_TTL = 86400; // 24h rolling window

export async function trackFallback(context: string, error?: unknown) {
  if (!config.osrm.url) return;
  logger.error({ err: error, context }, '[ROUTING FALLBACK] OSRM unreachable, using haversine');
  try {
    // Increment Redis counter for monitoring/alerting
    const count = await cacheGet<number>(FALLBACK_COUNTER_KEY) ?? 0;
    await cacheSet(FALLBACK_COUNTER_KEY, count + 1, FALLBACK_COUNTER_TTL);
  } catch { /* Redis failure shouldn't block the fallback */ }
}

// ---- Types ----

export interface EtaStop {
  orderId: string;
  sequence: number;
  etaMinutes: number | null;
  etaTimestamp: string | null;
  distanceKm: number | null;
}

export interface EtaResult {
  routeId: string;
  stops: EtaStop[];
  totalEtaMinutes: number;
  calculatedAt: string;
  source: 'google' | 'osrm' | 'haversine';
}

// ---- Traffic-Aware ETAs ----

/**
 * Get ETAs for ordered stops on a route.
 * Fallback chain: Google Routes (cached) → OSRM → haversine
 */
export async function getTrafficAwareETAs(
  routeId: string,
  origin: [number, number],
  stops: { orderId: string; sequence: number; lat: number; lng: number; serviceDurationMinutes?: number }[],
  vehicleType: string,
): Promise<EtaResult> {
  const now = new Date();

  if (stops.length === 0) {
    return { routeId, stops: [], totalEtaMinutes: 0, calculatedAt: now.toISOString(), source: 'haversine' };
  }

  const type = vehicleType as keyof typeof dwellTimesMinutes;
  const dwell = dwellTimesMinutes[type] ?? dwellTimesMinutes.car;

  // Try Google Routes API first (cached)
  const waypoints: [number, number][] = stops.map(s => [s.lat, s.lng]);
  const googleResult = await computeRouteETAs(routeId, origin, waypoints);

  if (googleResult && googleResult.legs.length > 0) {
    return buildEtaResult(routeId, stops, googleResult.legs.map(l => ({
      durationSeconds: l.durationSeconds,
      distanceMeters: l.distanceMeters,
    })), dwell, now, 'google');
  }

  // Try OSRM route
  try {
    const routeCoords: [number, number][] = [origin, ...waypoints];
    const osrmResult = await getDistanceMatrix(routeCoords);

    // Extract sequential leg durations/distances from matrix
    const legs = [];
    for (let i = 0; i < routeCoords.length - 1; i++) {
      legs.push({
        durationSeconds: osrmResult.durations[i][i + 1],
        distanceMeters: osrmResult.distances[i][i + 1],
      });
    }

    return buildEtaResult(routeId, stops, legs, dwell, now, 'osrm');
  } catch (err) {
    await trackFallback('getTrafficAwareETAs/osrm', err);
  }

  // Haversine fallback. Legs carry travel time ONLY; buildEtaResult adds each
  // stop's dwell. Using estimateEtaMinutes here would fold dwell into the leg
  // too and double-count it (compounding by stop).
  const legs = [];
  let prevLat = origin[0];
  let prevLng = origin[1];

  for (const stop of stops) {
    const dist = haversineDistance(prevLat, prevLng, stop.lat, stop.lng);
    const travelMin = estimateTravelMinutes(prevLat, prevLng, stop.lat, stop.lng, vehicleType);
    legs.push({
      durationSeconds: travelMin * 60,
      distanceMeters: dist * 1000,
    });
    prevLat = stop.lat;
    prevLng = stop.lng;
  }

  return buildEtaResult(routeId, stops, legs, dwell, now, 'haversine');
}

/**
 * Get ETAs using OSRM only (no Google). For high-frequency driver location updates.
 */
export async function getOsrmETAs(
  routeId: string,
  origin: [number, number],
  stops: { orderId: string; sequence: number; lat: number; lng: number; serviceDurationMinutes?: number }[],
  vehicleType: string,
): Promise<EtaResult> {
  const now = new Date();
  const type = vehicleType as keyof typeof dwellTimesMinutes;
  const dwell = dwellTimesMinutes[type] ?? dwellTimesMinutes.car;

  if (stops.length === 0) {
    return { routeId, stops: [], totalEtaMinutes: 0, calculatedAt: now.toISOString(), source: 'osrm' };
  }

  try {
    const routeCoords: [number, number][] = [origin, ...stops.map(s => [s.lat, s.lng] as [number, number])];
    const osrmResult = await getDistanceMatrix(routeCoords);

    const legs = [];
    for (let i = 0; i < routeCoords.length - 1; i++) {
      legs.push({
        durationSeconds: osrmResult.durations[i][i + 1],
        distanceMeters: osrmResult.distances[i][i + 1],
      });
    }

    return buildEtaResult(routeId, stops, legs, dwell, now, 'osrm');
  } catch (err) {
    await trackFallback('getOsrmETAs', err);
    // Legs carry travel time ONLY; buildEtaResult adds each stop's dwell.
    // estimateEtaMinutes would fold dwell into the leg too and double-count it.
    const legs = [];
    let prevLat = origin[0];
    let prevLng = origin[1];

    for (const stop of stops) {
      const dist = haversineDistance(prevLat, prevLng, stop.lat, stop.lng);
      const travelMin = estimateTravelMinutes(prevLat, prevLng, stop.lat, stop.lng, vehicleType);
      legs.push({
        durationSeconds: travelMin * 60,
        distanceMeters: dist * 1000,
      });
      prevLat = stop.lat;
      prevLng = stop.lng;
    }

    return buildEtaResult(routeId, stops, legs, dwell, now, 'haversine');
  }
}

// ---- Helpers ----

function buildEtaResult(
  routeId: string,
  stops: { orderId: string; sequence: number; lat: number; lng: number; serviceDurationMinutes?: number }[],
  legs: { durationSeconds: number; distanceMeters: number }[],
  dwellMinutes: number,
  now: Date,
  source: 'google' | 'osrm' | 'haversine',
): EtaResult {
  let cumulativeMinutes = 0;

  const etaStops: EtaStop[] = stops.map((stop, i) => {
    const leg = legs[i];
    if (!leg) {
      return {
        orderId: stop.orderId,
        sequence: stop.sequence,
        etaMinutes: null,
        etaTimestamp: null,
        distanceKm: null,
      };
    }

    const travelMinutes = leg.durationSeconds / 60;
    const arrivalMinutes = cumulativeMinutes + travelMinutes;
    cumulativeMinutes = arrivalMinutes + (stop.serviceDurationMinutes ?? dwellMinutes);
    const etaTimestamp = new Date(now.getTime() + arrivalMinutes * 60_000);

    return {
      orderId: stop.orderId,
      sequence: stop.sequence,
      etaMinutes: Math.round(arrivalMinutes * 10) / 10,
      etaTimestamp: etaTimestamp.toISOString(),
      distanceKm: Math.round(leg.distanceMeters / 10) / 100, // meters → km, 2 decimal
    };
  });

  return {
    routeId,
    stops: etaStops,
    totalEtaMinutes: Math.round(cumulativeMinutes * 10) / 10,
    calculatedAt: now.toISOString(),
    source,
  };
}

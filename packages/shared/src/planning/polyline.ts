/** Encoded polyline (precision 5) to [lng, lat] points, as maps want them. */
export function decodePolyline(text: string): [lng: number, lat: number][] {
  const points: [number, number][] = [];
  let i = 0;
  const next = () => {
    let bits = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = text.charCodeAt(i++) - 63;
      bits |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    return bits & 1 ? ~(bits >> 1) : bits >> 1;
  };
  let lat = 0;
  let lng = 0;
  while (i < text.length) {
    lat += next();
    lng += next();
    points.push([lng / 1e5, lat / 1e5]);
  }
  return points;
}

/** The streets saved in `routes.waypoints`; empty when none are known. */
export function routePath(waypoints: unknown): [lng: number, lat: number][] {
  const text = Array.isArray(waypoints) ? waypoints[0] : undefined;
  return typeof text === 'string' ? decodePolyline(text) : [];
}

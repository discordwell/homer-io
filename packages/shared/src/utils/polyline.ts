/** Google's encoded polyline with 5 decimals, the form OSRM returns. Points are [lng, lat], as on the map. */
export function decodePolyline(text: string): [number, number][] {
  const points: [number, number][] = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const next = () => {
    let value = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = text.charCodeAt(i++) - 63;
      value |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    return value & 1 ? ~(value >> 1) : value >> 1;
  };
  while (i < text.length) {
    lat += next();
    lng += next();
    points.push([lng / 1e5, lat / 1e5]);
  }
  return points;
}

export function encodePolyline(points: [number, number][]): string {
  let out = '';
  let lat = 0;
  let lng = 0;
  const put = (delta: number) => {
    let value = delta < 0 ? ~(delta << 1) : delta << 1;
    while (value >= 32) {
      out += String.fromCharCode((32 | (value & 31)) + 63);
      value >>= 5;
    }
    out += String.fromCharCode(value + 63);
  };
  for (const p of points) {
    const y = Math.round(p[1] * 1e5);
    const x = Math.round(p[0] * 1e5);
    put(y - lat);
    put(x - lng);
    lat = y;
    lng = x;
  }
  return out;
}

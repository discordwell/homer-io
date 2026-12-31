/** [lng, lat] points to an encoded polyline with 5 decimals, the form `routes.waypoints` holds. */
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

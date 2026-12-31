/**
 * One color per driver, kept in the database with the driver (`drivers.color`):
 * the same on the board, on Today, on every map and on the driver's phone.
 * `line` is drawn on the basemap, `ink` is the text on a fill of that color.
 */
export interface VanColor {
  line: string;
  ink: string;
}

const COLORS: VanColor[] = [
  { line: '#F59E0B', ink: '#1A1204' },
  { line: '#3B9EFF', ink: '#04121F' },
  { line: '#E8589C', ink: '#FFFFFF' },
  { line: '#1FB57A', ink: '#03170E' },
  { line: '#9B7BFF', ink: '#FFFFFF' },
  { line: '#F0603A', ink: '#FFFFFF' },
  { line: '#17B4C4', ink: '#021618' },
  { line: '#A3B82A', ink: '#141802' },
];

export function vanColor(color: number): VanColor {
  return COLORS[color % COLORS.length];
}

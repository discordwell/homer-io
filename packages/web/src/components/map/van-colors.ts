/**
 * One color per van, the same on the map, in the plan lanes and on the badges.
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

export function vanColor(index: number): VanColor {
  return COLORS[((index % COLORS.length) + COLORS.length) % COLORS.length];
}

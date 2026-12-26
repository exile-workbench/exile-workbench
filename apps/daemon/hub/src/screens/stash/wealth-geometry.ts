// The wealth chart's geometry (S31 R5): x by the walk's time, the line broken at a gap or an unknown total. A line only: an area below a baseline that is not 0 reads as the whole wealth.
import type { ChartPoint } from './stash-view.ts';

/** stash-watch walks every ten minutes (S29 R6). */
const WALK_MS = 600_000;
const GAP_MS = 3 * WALK_MS;

type Box = { readonly w: number; readonly h: number };

export type WealthGeometry = {
  /** SVG paths, a lone point a closed dot. */
  readonly runs: readonly string[];
  /** Each point's x. */
  readonly xs: readonly number[];
};

type Placed = { readonly x: number; readonly y: number; readonly takenAtMs: number };

const round2 = (n: number): number => Math.round(n * 100) / 100;

const broken = (prev: Placed | null, next: ChartPoint): boolean =>
  prev === null || next.takenAtMs - prev.takenAtMs > GAP_MS;

// Points next to each other in time, an unknown total between two runs.
const runsOf = (
  points: readonly ChartPoint[],
  place: (point: ChartPoint, chaos: number) => Placed,
): readonly (readonly Placed[])[] => {
  const runs: Placed[][] = [];
  let prev: Placed | null = null;
  for (const point of points) {
    if (point.chaos === null) {
      prev = null;
    } else {
      const placed = place(point, point.chaos);
      if (broken(prev, point)) {
        runs.push([]);
      }
      runs.at(-1)?.push(placed);
      prev = placed;
    }
  }
  return runs;
};

const pathOf = (run: readonly Placed[]): string => {
  const d = run.map((p, n) => `${n === 0 ? 'M' : 'L'}${String(p.x)} ${String(p.y)}`).join(' ');
  return run.length === 1 ? `${d} Z` : d;
};

/** Null: fewer than two known totals, no chart. Points oldest first, the first and the last known. */
export const wealthGeometry = (points: readonly ChartPoint[], box: Box): WealthGeometry | null => {
  const totals = points.flatMap((p) => (p.chaos === null ? [] : [p.chaos]));
  const from = points[0]?.takenAtMs ?? 0;
  const span = (points.at(-1)?.takenAtMs ?? 0) - from;
  if (totals.length < 2 || span <= 0) {
    return null;
  }
  const min = Math.min(...totals);
  const max = Math.max(...totals);
  const xOf = (p: ChartPoint): number => round2(((p.takenAtMs - from) / span) * box.w);
  const yOf = (v: number): number =>
    round2(max === min ? box.h / 2 : box.h - ((v - min) / (max - min)) * box.h);
  const place = (p: ChartPoint, chaos: number): Placed => ({
    x: xOf(p),
    y: yOf(chaos),
    takenAtMs: p.takenAtMs,
  });
  return { runs: runsOf(points, place).map(pathOf), xs: points.map(xOf) };
};

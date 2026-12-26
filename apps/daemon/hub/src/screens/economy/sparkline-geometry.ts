// The sparkline's geometry (S15c R31): the known span's runs as SVG paths, each with its area, and the zero hairline.

type Box = { readonly w: number; readonly h: number };
type Run = { readonly d: string; readonly area: string };

/** Null: fewer than two known points, the empty box. */
export type SparklineGeometry = { readonly runs: readonly Run[]; readonly zeroY: number | null };

const round2 = (n: number): number => Math.round(n * 100) / 100;

// Runs of consecutive known points, as index lists.
const runsOf = (points: readonly (number | null)[], from: number, to: number): number[][] => {
  const runs: number[][] = [];
  let current: number[] = [];
  for (let i = from; i <= to; i += 1) {
    if (points[i] === null) {
      runs.push(current);
      current = [];
    } else {
      current.push(i);
    }
  }
  runs.push(current);
  return runs.filter((r) => r.length > 0);
};

export const sparklineGeometry = (
  points: readonly (number | null)[],
  box: Box,
): SparklineGeometry | null => {
  const known = points.flatMap((p, i) => (p === null ? [] : [{ i, v: p }]));
  const first = known[0];
  const last = known.at(-1);
  if (first === undefined || last === undefined || known.length < 2) {
    return null;
  }
  const values = known.map((k) => k.v);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = last.i - first.i;
  const x = (i: number): number => round2(((i - first.i) / span) * box.w);
  const y = (v: number): number =>
    round2(max === min ? box.h / 2 : box.h - ((v - min) / (max - min)) * box.h);
  const runs = runsOf(points, first.i, last.i).map((run) => {
    const d = run
      .map((i, n) => `${n === 0 ? 'M' : 'L'}${String(x(i))} ${String(y(points[i] ?? 0))}`)
      .join(' ');
    const head = run[0] ?? first.i;
    const tail = run.at(-1) ?? head;
    return {
      d,
      area: `${d} L${String(x(tail))} ${String(box.h)} L${String(x(head))} ${String(box.h)} Z`,
    };
  });
  return { runs, zeroY: min < 0 && max > 0 ? y(0) : null };
};

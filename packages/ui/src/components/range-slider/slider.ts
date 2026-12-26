// The range slider's arithmetic (S15c R33), ported from the pricer's stash `ui/slider.ts`. Pure, imports nothing.

/** The track's bounds. */
type Track = { readonly min: number; readonly max: number };
type Pair = readonly [number, number];
type Thumb = 0 | 1;

/** The largest ladder rung still a number: 2e308 overflows to Infinity. */
const MAX_NICE_STEP = 1e308;

const rungOf = (n: number): number => {
  if (n <= 1) {
    return 1;
  }
  if (n <= 2) {
    return 2;
  }
  return n <= 5 ? 5 : 10;
};

/** 1, 2 or 5 times a power of ten, rounded up: never more stops than asked for. */
export const niceStep = (span: number): number => {
  if (!Number.isFinite(span) || span <= 0) {
    return 1;
  }
  const mag = 10 ** Math.floor(Math.log10(span));
  const step = rungOf(span / mag) * mag;
  return Number.isFinite(step) ? step : MAX_NICE_STEP;
};

/** 500 stops across the track: at least 1 on an integer track, at most 0.1 on a non-integer one under 100. */
export const stepFor = (max: number, { integer }: { readonly integer: boolean }): number => {
  if (!Number.isFinite(max) || max <= 0) {
    return integer ? 1 : 0.1;
  }
  const raw = niceStep(max / 500);
  if (integer) {
    return Math.max(1, raw);
  }
  return max < 100 ? Math.min(raw, 0.1) : raw;
};

const decimalsOf = (step: number): number => {
  const text = String(step);
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
};

/** The highest known value rounded up to the step; nulls are not zeros. */
export const ceilingFor = (values: readonly (number | null)[], step: number): number => {
  const max = Math.max(0, ...values.filter((v): v is number => v !== null && Number.isFinite(v)));
  if (max === 0 || !Number.isFinite(step) || step <= 0) {
    return max;
  }
  return Number((Math.ceil(max / step) * step).toFixed(decimalsOf(step)));
};

const fitTo = (v: number, track: Track, edge: number): number =>
  Number.isFinite(v) ? Math.min(track.max, Math.max(track.min, v)) : edge;

/** An external pair: into the track, then in order. */
export const clampRange = ([lo, hi]: Pair, track: Track): [number, number] => {
  const a = fitTo(lo, track, track.min);
  const b = fitTo(hi, track, track.max);
  return a <= b ? [a, b] : [b, a];
};

/** The lower thumb moved: it clamps at the upper, which never moves. */
export const moveLo = ([lo, hi]: Pair, track: Track): [number, number] => {
  const b = fitTo(hi, track, track.max);
  return [Math.min(fitTo(lo, track, track.min), b), b];
};

/** The upper thumb moved: it clamps at the lower, which never moves. */
export const moveHi = ([lo, hi]: Pair, track: Track): [number, number] => {
  const a = fitTo(lo, track, track.min);
  return [a, Math.max(fitTo(hi, track, track.max), a)];
};

// Reka wrote at the active index: the other bound survives; else the active one does.
const writtenOf = (model: Pair, sorted: Pair, active: Thumb): number => {
  const [a, b] = sorted;
  const other = model[active === 0 ? 1 : 0];
  if (a === other) {
    return b;
  }
  if (b === other) {
    return a;
  }
  return a === model[active] ? b : a;
};

/** Reka's sorted update with the moved thumb named: the active thumb takes the written value and never swaps the pair. */
export const thumbMove = (
  model: Pair,
  sorted: readonly number[],
  move: Track & { readonly active: Thumb },
): [number, number] => {
  const [a, b] = sorted;
  if (a === undefined) {
    return [model[0], model[1]];
  }
  if (b === undefined) {
    return [a, a];
  }
  const written = writtenOf(model, [a, b], move.active);
  return move.active === 0 ? moveLo([written, model[1]], move) : moveHi([model[0], written], move);
};

/** Which thumb a press at `x` takes: inside both boxes is null (the first move decides). */
export const pressThumb = (x: number, mid: Pair, half: number): Thumb | null => {
  const d0 = Math.abs(x - mid[0]);
  const d1 = Math.abs(x - mid[1]);
  if (d0 <= half && d1 <= half) {
    return null;
  }
  if (d0 !== d1) {
    return d0 < d1 ? 0 : 1;
  }
  return x > mid[1] ? 1 : 0;
};

/** An undecided press's first move: left takes the lower thumb, right the upper. */
export const dragThumb = (dx: number): Thumb | null => {
  if (dx === 0) {
    return null;
  }
  return dx < 0 ? 0 : 1;
};

/** PageUp and PageDown move ten steps. */
export const PAGE_STEPS = 10;

const keyTarget = (now: number, key: string, track: Track & { readonly step: number }) => {
  const moves: Readonly<Record<string, number>> = {
    Home: track.min,
    End: track.max,
    PageUp: Math.min(track.max, now + track.step * PAGE_STEPS),
    PageDown: Math.max(track.min, now - track.step * PAGE_STEPS),
  };
  return moves[key] ?? null;
};

/** Home, End, PageUp and PageDown on the active thumb; null for any other key. */
export const keyMove = (
  model: Pair,
  press: { readonly active: Thumb; readonly key: string },
  track: Track & { readonly step: number },
): [number, number] | null => {
  const to = keyTarget(model[press.active], press.key, track);
  if (to === null) {
    return null;
  }
  const raw: [number, number] = press.active === 0 ? [to, model[1]] : [model[0], to];
  return thumbMove(
    model,
    raw.toSorted((x, y) => x - y),
    { ...track, active: press.active },
  );
};

/** A bound as its field shows it: digits grouped by commas, every decimal kept, nothing for no bound. */
export const groupedText = (n: number): string =>
  Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 20 }) : '';

// Commas that group thousands; any other comma is no number, so a decimal one is never read as a thousand.
const GROUPED = /^-?\d{1,3}(?:,\d{3})+(?:\.\d*)?$/u;

const readTyped = (text: string): number | null => {
  const t = text.trim();
  if (t === '') {
    return null;
  }
  const n = Number(GROUPED.test(t) ? t.replaceAll(',', '') : t);
  return Number.isFinite(n) ? n : Number.NaN;
};

type Field = 'lo' | 'hi';

/** What a typed pair becomes: the bounds to take, and the refused field with its reason. */
type Typed = {
  readonly lo: number;
  readonly hi: number;
  readonly bad: { readonly which: Field; readonly why: string } | null;
};

/**
 * The two typed fields. An empty one is no bound: the track's end, or Infinity on an open track, whose end is not known
 * yet and refuses no high value. A word, a crossed pair and a lower bound off the track keep the last good pair; an
 * upper one past the end is taken as the end. Each names its field and why.
 */
export const typedRange = (
  typed: { readonly lo: string; readonly hi: string },
  o: Track & { readonly open: boolean; readonly edited: Field; readonly last: Pair },
): Typed => {
  const end = o.open ? Number.POSITIVE_INFINITY : o.max;
  const lo = readTyped(typed.lo) ?? o.min;
  const hi = readTyped(typed.hi) ?? end;
  const outside = o.open
    ? `lower than ${groupedText(o.min)}`
    : `outside ${groupedText(o.min)} – ${groupedText(o.max)}`;
  const refuse = (which: Field, why: string): Typed => ({
    lo: o.last[0],
    hi: o.last[1],
    bad: { which, why },
  });
  if (Number.isNaN(lo) || Number.isNaN(hi)) {
    return refuse(Number.isNaN(lo) ? 'lo' : 'hi', 'type a number');
  }
  if (lo < o.min || lo > end) {
    return refuse('lo', outside);
  }
  if (hi < o.min) {
    return refuse('hi', outside);
  }
  if (lo > hi) {
    return refuse(
      o.edited,
      o.edited === 'lo' ? 'higher than the maximum' : 'lower than the minimum',
    );
  }
  return hi > end ? { lo, hi: end, bad: { which: 'hi', why: outside } } : { lo, hi, bad: null };
};

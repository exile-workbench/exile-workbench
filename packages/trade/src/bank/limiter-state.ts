// A family limiter as plain state and back (R6, R24), and the late restore's merge of state observed while unread (R12).
import type { Family } from '@exile-workbench/contracts';
import { isPluginFamily } from '@exile-workbench/contracts/plugins';
import { GATE_CEILING_MS, PASS_RESOLUTION_BOUND_MS, SELF_RULE } from './constants.ts';
import { createFamilyLimiter, type FamilyCounters, type FamilyLimiter } from './family-limiter.ts';
import { seedWindowsFor, type FamilyTable } from './families.ts';
import type { ForeignBurnState, FamilyState, WindowState } from './snapshot.ts';
import type { BankLog, TransportIdentityId } from './types.ts';
import { createWindow, padOf, sameWindow, type WindowSpec } from './window.ts';

// A held slot is saved as released at the latest instant its pass can resolve (R6, R24: 500 ms after the
// save started), so a crash between the save and the send never restores a slot freer than it was (I5).
// The saver encodes when the save starts, so `nowMs` is that start.
export const familyStateOf = (limiter: FamilyLimiter, nowMs: number): FamilyState => ({
  gateUntilMs: limiter.gateUntil,
  windows: limiter.windows.map((w) => {
    const held = nowMs + PASS_RESOLUTION_BOUND_MS + w.periodMs + w.padMs;
    const releasesMs = [...w.releases(), ...Array.from({ length: w.pending() }, () => held)];
    return {
      rule: w.rule,
      max: w.max,
      periodMs: w.periodMs,
      timeoutMs: w.timeoutMs,
      releasesMs: releasesMs.toSorted((a, b) => a - b),
    };
  }),
  foreignBurns: limiter.foreignBurns.map((b) => ({ atMs: b.at, requests: b.requests })),
});

export const limiterOf = (
  family: Family,
  state: FamilyState | undefined,
  counters: FamilyCounters | undefined,
): FamilyLimiter =>
  createFamilyLimiter({
    family,
    ...(counters === undefined ? {} : { counters }),
    ...(state === undefined
      ? {}
      : {
          windows: state.windows.map((w) => createWindow(w, w.releasesMs)),
          gateUntil: state.gateUntilMs,
          foreignBurns: state.foreignBurns.map((b) => ({ at: b.atMs, requests: b.requests })),
        }),
  });

/** S48 R23: a plugin family with no restored row starts on its table's declared window. */
export const startState = (
  family: Family,
  restored: FamilyState | undefined,
  table: Pick<FamilyTable, 'seedWindowsFor'>,
): FamilyState | undefined =>
  restored !== undefined || seedWindowsFor(family).length > 0
    ? restored
    : {
        gateUntilMs: 0,
        windows: table.seedWindowsFor(family).map((w) => ({ ...w, releasesMs: [] })),
        foreignBurns: [],
      };

// Aligned on the newest release, each kept release is the later of the two: the longer list's count, no release earlier.
const mergeReleases = (a: readonly number[], b: readonly number[]): number[] => {
  const [long, short] = a.length >= b.length ? [a, b] : [b, a];
  const offset = long.length - short.length;
  return long
    .map((r, i) => (i < offset ? r : Math.max(r, short[i - offset] ?? r)))
    .toSorted((x, y) => x - y);
};

// No header names a rule `''` or `self` (R3), and `self` is ours (R6): such a saved window was declared, never learned (S48 R23).
const isOurs = (w: WindowSpec): boolean => w.rule === '' || w.rule === SELF_RULE;

// Each release moved to its own resolution instant plus `to`'s period and pad (R6).
const releasesUnder = (w: WindowState, to: WindowSpec): number[] => {
  const shift = to.periodMs + padOf(to.rule) - (w.periodMs + padOf(w.rule));
  return w.releasesMs.map((r) => r + shift);
};

// The saved windows under the window declared now. One of the declaration's own named rule may be the site's: it stays
// and the stricter governs. Null when no window is one an earlier declaration could have left: the site's took its place (R5).
const declaredOver = (
  saved: readonly WindowState[],
  declared: WindowSpec,
): readonly WindowState[] | null => {
  const left = saved.filter((w) => isOurs(w) || w.rule === declared.rule);
  if (left.length === 0) {
    return null;
  }
  const same = saved.find((w) => sameWindow(w, declared));
  const spent = same === undefined ? left : left.filter((w) => w === same || isOurs(w));
  const window: WindowState = {
    ...declared,
    timeoutMs:
      same === undefined || isOurs(same)
        ? declared.timeoutMs
        : Math.max(same.timeoutMs, declared.timeoutMs),
    releasesMs: spent.map((w) => releasesUnder(w, declared)).reduce<number[]>(mergeReleases, []),
  };
  return [window, ...saved.filter((w) => w !== same && !isOurs(w))];
};

type Redeclaring = {
  readonly table: Pick<FamilyTable, 'seedWindowsFor'>;
  readonly identity: TransportIdentityId;
  readonly log: BankLog;
  readonly nowMs: number;
};

const specOf = ({ rule, max, periodMs, timeoutMs }: WindowSpec): WindowSpec => ({
  rule,
  max,
  periodMs,
  timeoutMs,
});

/** S48 R23: a declared plugin family's restored row under its window. A built-in family's row is answered as is. */
export const redeclared = (family: Family, saved: FamilyState, opts: Redeclaring): FamilyState => {
  const [declared] = isPluginFamily(family) ? opts.table.seedWindowsFor(family) : [];
  if (declared === undefined) {
    return saved;
  }
  const over = declaredOver(saved.windows, declared);
  if (over === null) {
    opts.log.warn({
      event: 'restore-declaration-not-applied',
      identity: opts.identity,
      family,
      saved: saved.windows.map(specOf),
      declared: specOf(declared),
    });
  }
  // A passed release is kept as long as the longest window GGG published: a longer period declared later counts it.
  return {
    ...saved,
    windows: (over ?? saved.windows).map((w) => ({
      ...w,
      releasesMs: w.releasesMs.filter((r) => r > opts.nowMs - GATE_CEILING_MS),
    })),
  };
};

const sameBurn = (x: ForeignBurnState, y: ForeignBurnState): boolean =>
  x.atMs === y.atMs && x.requests === y.requests;

// A seed window nothing has counted on yet: it carries no spend, only the cold guess the restored windows replace (R7).
const untouchedSeed = (seeds: readonly WindowSpec[], w: WindowState): boolean =>
  w.releasesMs.length === 0 && seeds.some((s) => sameWindow(s, w));

/**
 * The later gate, every window of either side (one shared window keeps the larger count), the union of burns.
 * An untouched window of `b` that is one of the family's `seeds` is dropped when `a` has windows.
 */
export const mergeFamily = (
  a: FamilyState | undefined,
  b: FamilyState,
  seeds: readonly WindowSpec[],
): FamilyState => {
  if (a === undefined) {
    return b;
  }
  const windows: WindowState[] = a.windows.map((w) => {
    const other = b.windows.find((o) => sameWindow(o, w));
    return other === undefined
      ? w
      : { ...w, releasesMs: mergeReleases(w.releasesMs, other.releasesMs) };
  });
  const onlyB = b.windows.filter((o) => !a.windows.some((w) => sameWindow(w, o)));
  windows.push(...onlyB.filter((o) => a.windows.length === 0 || !untouchedSeed(seeds, o)));
  const burns = [...a.foreignBurns];
  burns.push(...b.foreignBurns.filter((o) => !burns.some((x) => sameBurn(x, o))));
  return {
    gateUntilMs: Math.max(a.gateUntilMs, b.gateUntilMs),
    windows,
    foreignBurns: burns.toSorted((x, y) => x.atMs - y.atMs),
  };
};

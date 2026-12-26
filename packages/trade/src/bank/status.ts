// The bank status of one identity (R30): windows, queue, gate, spend and the click wait per family, the ceiling, incidents, save health.
import type { BankFamilyStatus, BankStatus, BankWindow, Family } from '@exile-workbench/contracts';
import { MAX_BANK_INCIDENTS } from '@exile-workbench/contracts';
import type { BackgroundCeiling } from './background-ceiling.ts';
import { capacityFor, type ForeignBurn } from './capacity.ts';
import { BACKGROUND_SEARCHES_PER_HOUR, INCIDENT_HORIZON_MS } from './constants.ts';
import { estimateWait } from './estimate.ts';
import { FAMILIES, seedWindowsFor, type FamilyTable } from './families.ts';
import type { SaveHealth } from './saver.ts';
import type { IncidentState } from './snapshot.ts';
import { createWindow, type LimitWindow, type WindowSpec } from './window.ts';

/** What the status reads of one family's limiter, plus its queue depth. */
export type FamilyStatusInput = {
  readonly windows: readonly LimitWindow[];
  readonly foreignBurns: readonly ForeignBurn[];
  /** Monotonic ms; at or before now = no gate. */
  readonly gateUntilMs: number;
  readonly queued: number;
  readonly tooManyRequests: number;
  /** Cumulative foreign requests since start. */
  readonly foreignSpend: number;
  /** Grants per origin over the last 21600000 ms (`FamilyLimiter.spend`). */
  readonly spend: ReadonlyMap<string, number>;
};

export type StatusInput = {
  readonly identity: string;
  /** A family not in the map has no limiter yet and reads as its seed (R1 creates it on first use). */
  readonly families: ReadonlyMap<Family, FamilyStatusInput>;
  readonly ceiling: Pick<BackgroundCeiling, 'used' | 'reserving'>;
  /** R34: the slots the reserve keeps on this identity (`BackgroundReserve.held`). */
  readonly reserved: number;
  /** The incident ring, instants monotonic. */
  readonly incidents: readonly IncidentState[];
};

export type StatusDeps = {
  readonly health: () => SaveHealth;
  readonly wallNow: () => number;
  /** S48 R23: the families the answer lists, with their seeds; absent = the built-in ones. */
  readonly families?: Pick<FamilyTable, 'families' | 'seedWindowsFor'>;
};

const MS_PER_SEC = 1000;

const unusedFamily = (seeds: readonly WindowSpec[]): FamilyStatusInput => ({
  windows: seeds.map((spec) => createWindow(spec)),
  foreignBurns: [],
  gateUntilMs: 0,
  queued: 0,
  tooManyRequests: 0,
  foreignSpend: 0,
  spend: new Map(),
});

const windowsOf = (f: FamilyStatusInput, nowMs: number): readonly BankWindow[] => {
  const background = capacityFor(f.windows, {
    priority: 'background',
    foreignBurns: f.foreignBurns,
    nowMs,
  });
  return f.windows.map((w, i) => ({
    max: w.max,
    periodSec: Math.round(w.periodMs / MS_PER_SEC),
    used: w.live(nowMs),
    rule: w.rule,
    backgroundMax: background[i] ?? 0,
  }));
};

const familyStatus = (f: FamilyStatusInput, nowMs: number): BankFamilyStatus => {
  // Ceil: the monotonic clock is fractional, the contract's field is an integer, and a wait never rounds down.
  const gatedMs = Math.max(0, Math.ceil(f.gateUntilMs - nowMs));
  // nextSlotMs is the click estimate for one grant: 0 while free (R30).
  const nextSlotMs = estimateWait(f.windows, {
    priority: 'click',
    foreignBurns: f.foreignBurns,
    count: 1,
    gateLeftMs: gatedMs,
    nowMs,
  });
  return {
    windows: windowsOf(f, nowMs),
    queued: f.queued,
    gatedMs,
    spend: Object.fromEntries(f.spend),
    tooManyRequests: f.tooManyRequests,
    foreignSpend: f.foreignSpend,
    nextSlotMs: Math.ceil(nextSlotMs),
  };
};

// Monotonic to wall epoch, R33's conversion: wallNow - monoNow + atMs.
const toWall = (
  atMs: number,
  clocks: { readonly wallNow: number; readonly nowMs: number },
): number => Math.round(clocks.wallNow - clocks.nowMs + atMs);

/** One identity's `BankStatus`: every family in R1 order, incidents of the last 86400000 ms newest first. */
export const buildStatus = (input: StatusInput, deps: StatusDeps, nowMs: number): BankStatus => {
  const clocks = { wallNow: deps.wallNow(), nowMs };
  const table = deps.families ?? { families: () => FAMILIES, seedWindowsFor };
  const families = Object.fromEntries(
    table
      .families()
      .map((family) => [
        family,
        familyStatus(
          input.families.get(family) ?? unusedFamily(table.seedWindowsFor(family)),
          nowMs,
        ),
      ]),
  );
  const incidents = input.incidents
    .filter((e) => nowMs - e.atMs < INCIDENT_HORIZON_MS)
    .toSorted((a, b) => b.atMs - a.atMs)
    .slice(0, MAX_BANK_INCIDENTS)
    .map(({ atMs, ...rest }) => ({ ...rest, tsMs: toWall(atMs, clocks) }));
  const health = deps.health();
  return {
    identity: input.identity,
    families,
    backgroundSearches: {
      max: BACKGROUND_SEARCHES_PER_HOUR,
      // BACKGROUND_WINDOW_MS in seconds: S1's schema types it as the literal 3600.
      periodSec: 3600,
      used: input.ceiling.used(nowMs),
      reserved: input.reserved,
      // Review S1: the wait of an origin the reserve does not keep, so 7 used and 1 reserved reads closed.
      resetMs: Math.ceil(input.ceiling.reserving(input.reserved).retryAfterMs(nowMs)),
    },
    incidents,
    persisted: {
      // A wall instant: the Hub paints its age (S15a R19). toWall rounds the fractional monotonic clock.
      lastStoredMs: health.lastStoredMs === null ? null : toWall(health.lastStoredMs, clocks),
      consecutiveFailures: health.consecutiveFailures,
    },
    // The old service's guard is gone (26.12.2026); the member stays, as a contract only grows (TS-MOD-27) and a plugin reads it.
    guard: { verdict: 'not-running', atMs: null },
  };
};

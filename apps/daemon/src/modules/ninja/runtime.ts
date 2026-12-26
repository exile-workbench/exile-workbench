// The ninja runtime (S8 R15, R16, R30, S17 R20, R23, R28): the one home of the module's in-memory state, the per-league memo keyed by row id,
// the view read from it, the unique types' age and the per-league EE2 blob memo.
import {
  isUniqueType,
  type LeagueId,
  type NinjaPriceTable,
  type Result,
} from '@exile-workbench/contracts';
import { buildNinjaView, createPassAge, type NinjaView } from '@exile-workbench/pricing';
import type { NinjaPassRow, NinjaStore } from '@exile-workbench/store';
import type { MonotonicClock } from '@exile-workbench/workers';
import { readNewestPass, storedPassOf, type StoredPass } from './start-read.ts';

/** The job's `runNow`, declared here: it shares the job's one gate. */
type RunNow = (o: { readonly force: boolean }) => Promise<unknown>;

type Fill = Parameters<typeof buildNinjaView>[0]['fill'];

type PassAge = ReturnType<typeof createPassAge>;

/** The pass under way's Currency body, derived alone (R15, R31). */
type HeldPass = {
  readonly league: LeagueId;
  readonly downloadedMs: number;
  readonly table: NinjaPriceTable;
};

type NinjaRuntimeDeps = {
  readonly store: Pick<NinjaStore, 'newest'>;
  /** The configured leagues, read once at start (R30). */
  readonly leagues: readonly LeagueId[];
  readonly clock: MonotonicClock;
  /** Epoch ms, the wall clock adapter: a pass ages by wall time (R15). */
  readonly wallMs: () => number;
  /** `ninja.enabled` (R29). */
  readonly enabled: () => boolean;
  /** PoE2 presence: true running, false closed, null unknown (R9). */
  readonly gameRunning: () => boolean | null;
  /** The fill of the pass under way, for the missing view's text (R19). */
  readonly fillOf: (league: LeagueId) => Fill;
  readonly runNow: RunNow;
  /** S16 A16: the game's league epoch; a pass from before it is not served. Absent = none. */
  readonly notBeforeMs: () => number | null;
};

/** The last read of a league: its newest row (the memo, keyed by row id), or the store's reason. */
type ReadState =
  | { readonly kind: 'read'; readonly newest: StoredPass | null }
  | { readonly kind: 'failed'; readonly reason: string };

/** Every per-league map, keyed by the league name as stored. */
type Memory = {
  readonly reads: Map<string, ReadState>;
  readonly held: Map<string, HeldPass>;
  readonly readAt: Map<string, number>;
  readonly passAges: Map<string, PassAge>;
  /** S17 R20: one EE2 blob per league, keyed by the row it was built from. */
  readonly blobs: Map<string, { readonly rowId: number; readonly blob: BlobResult }>;
};

/** S17 R20: a blob, or why the row has none (its payload is '', absent or no pass). */
type BlobResult = Result<string, 'unreadable-payload'>;

const IDLE = { state: 'idle', waitMs: null } as const satisfies Fill;

const passAgeOf = (memory: Memory, league: string): PassAge => {
  const known = memory.passAges.get(league);
  if (known !== undefined) {
    return known;
  }
  const created = createPassAge();
  memory.passAges.set(league, created);
  return created;
};

const newestOf = (read: ReadState | undefined): StoredPass | null =>
  read?.kind === 'read' ? read.newest : null;

/** True once the league's newest row has read; a failed or absent read is retried, once per call (R30). */
const ensureReadOf =
  (memory: Memory, store: Pick<NinjaStore, 'newest'>) =>
  (league: LeagueId): boolean => {
    if (memory.reads.get(league)?.kind === 'read') {
      return true;
    }
    const read = readNewestPass(store, league);
    memory.reads.set(
      league,
      read.ok ? { kind: 'read', newest: read.value } : { kind: 'failed', reason: read.error },
    );
    return read.ok;
  };

/** The view from memory alone: no store call, no network, no payload parse (R16). */
const viewOf = (memory: Memory, deps: NinjaRuntimeDeps, league: LeagueId | null): NinjaView => {
  const read = league === null ? undefined : memory.reads.get(league);
  return buildNinjaView({
    league,
    newestRow: newestOf(read),
    heldCurrency: league === null ? null : (memory.held.get(league) ?? null),
    enabled: deps.enabled(),
    storeReason: read?.kind === 'failed' ? read.reason : null,
    fill: league === null ? IDLE : deps.fillOf(league),
    wallMs: deps.wallMs(),
    notBeforeMs: deps.notBeforeMs() ?? null,
  });
};

/** A read marks interest and, with no servable stored pass, asks the job for one through its one gate (R9, R16). */
const noteRead = (
  memory: Memory,
  deps: NinjaRuntimeDeps,
  read: { readonly league: LeagueId; readonly view: NinjaView },
): void => {
  const monoMs = deps.clock.now();
  memory.readAt.set(read.league, monoMs);
  passAgeOf(memory, read.league).markInterest(monoMs);
  const servedStored = read.view.kind === 'ready' && read.view.from.source === 'archived';
  if (!servedStored && deps.enabled()) {
    // runNow never rejects: a throwing tick is a failed tick inside the job.
    deps.runNow({ force: false }).catch(() => undefined);
  }
};

const stateOf = (memory: Memory, deps: NinjaRuntimeDeps) => ({
  ensureRead: ensureReadOf(memory, deps.store),
  /** The league's newest row as last read, `null` with none or before a read succeeded. */
  newestRow: (league: LeagueId): StoredPass | null => newestOf(memory.reads.get(league)),
  lastReadMonoMs: (league: LeagueId): number | null => memory.readAt.get(league) ?? null,
  /** Presence is sampled here too, so a closed game ends interest at the next status read (R9, R33). */
  passAgeMs: (league: LeagueId): number | null => {
    const monoMs = deps.clock.now();
    const age = passAgeOf(memory, league);
    age.presence({ monoMs, running: deps.gameRunning() === true });
    return age.ageMs(monoMs);
  },
  /** The row ids the memo holds, one per league at most. */
  memoRowIds: (): number[] =>
    [...memory.reads.values()].flatMap((read) => {
      const newest = newestOf(read);
      return newest === null ? [] : [newest.id];
    }),
});

/** S17 R28: the served row's age when it read a unique type, else null. From memory: no store call, no interest mark, no runNow. */
const uniquesAgeOf =
  (memory: Memory, deps: NinjaRuntimeDeps) =>
  (league: LeagueId): number | null => {
    const served = viewOf(memory, deps, league);
    return served.kind === 'ready' &&
      served.from.source === 'archived' &&
      served.table.readTypes.some(isUniqueType)
      ? served.ageMs
      : null;
  };

/** S17 R20, R23: the league's blob for a row, built once per row: a memo hit never calls the build. */
const blobOf =
  (memory: Memory) =>
  (league: LeagueId, rowId: number, build: () => BlobResult): BlobResult => {
    const memo = memory.blobs.get(league);
    if (memo?.rowId === rowId) {
      return memo.blob;
    }
    const blob = build();
    memory.blobs.set(league, { rowId, blob });
    return blob;
  };

export const createNinjaRuntime = (deps: NinjaRuntimeDeps) => {
  const memory: Memory = {
    reads: new Map(),
    held: new Map(),
    readAt: new Map(),
    passAges: new Map(),
    blobs: new Map(),
  };
  const state = stateOf(memory, deps);
  for (const league of deps.leagues) {
    state.ensureRead(league);
  }

  const view = (league: LeagueId | null): NinjaView => {
    // R29, R30: a disabled job never ticks, so the read retries a failed store read itself.
    if (league !== null && memory.reads.get(league)?.kind === 'failed') {
      state.ensureRead(league);
    }
    const answer = viewOf(memory, deps, league);
    if (league !== null) {
      noteRead(memory, deps, { league, view: answer });
    }
    return answer;
  };

  /** A row committed: the league's memo moves to it, parsed once, and its held body is dropped (R15, AC39). */
  const onStored = (row: NinjaPassRow): void => {
    if (newestOf(memory.reads.get(row.league))?.id !== row.id) {
      memory.reads.set(row.league, { kind: 'read', newest: storedPassOf(row) });
    }
    // A row of a dropped pass leaves the next pass's held body (another download) in place, logged if dropped (R31).
    if (memory.held.get(row.league)?.table.currencySha256 === row.currency_sha256) {
      memory.held.delete(row.league);
    }
    passAgeOf(memory, row.league).onPass(deps.clock.now());
  };

  /** The pass under way holds its Currency body: served as `held` while no stored pass is (R15, R31). */
  const onHeld = (pass: HeldPass): void => {
    memory.held.set(pass.league, pass);
  };

  /** The pass under way is dropped: its held body is served no more (R15). Returns it, `null` when none. */
  const dropHeld = (league: LeagueId): HeldPass | null => {
    const held = memory.held.get(league) ?? null;
    memory.held.delete(league);
    return held;
  };

  /** PoE2 presence holds the league of interest while it reads running, ticks or none (R9, R33). Unknown is not running. */
  const notePresence = (league: LeagueId): void => {
    passAgeOf(memory, league).presence({
      monoMs: deps.clock.now(),
      running: deps.gameRunning() === true,
    });
  };

  return {
    view,
    onStored,
    onHeld,
    dropHeld,
    notePresence,
    state,
    uniquesAgeOf: uniquesAgeOf(memory, deps),
    blobOf: blobOf(memory),
  };
};

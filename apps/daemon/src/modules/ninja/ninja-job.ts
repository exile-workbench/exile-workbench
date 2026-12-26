// The ninja job (S8 R4, R27, R28, S17 R1): ADR-0003's job over the due decision, the download step, the pass store and the read runtime, every wait on the monotonic clock.
import {
  NINJA_EXCHANGE_TYPES,
  NINJA_TYPES,
  type CurrencyId,
  type LeagueId,
  type NinjaType,
  type Result,
} from '@exile-workbench/contracts';
import {
  derivePriceTable,
  isExaltedQuoted,
  missingTypes,
  newPass,
  nextType,
  pacingAllows,
} from '@exile-workbench/pricing';
import type { ArchiveAnswer, ArchiveFailure, ArchiveRef, NinjaStore } from '@exile-workbench/store';
import type { BankRequest, Grant, ObserveInput, TradeTransport } from '@exile-workbench/trade';
import type { InProcessSpec, M2Job, MonotonicClock, TickOutcome } from '@exile-workbench/workers';
import { createDownloadStep } from './download-step.ts';
import { decideTick } from './due.ts';
import { createNinjaRuntime } from './runtime.ts';
import { guardTick } from './start-read.ts';
import { createPassStore, REFUSED_HOLD_MS } from './store-pass.ts';

/** R27: ADR-0003's values for the one poe.ninja PoE2 job. */
const JOB_SPEC = {
  name: 'ninja-poe2',
  game: 'poe2',
  intervalMs: 30_000,
  ceilingMs: 300_000,
  jitter: 0.3,
  standDownMs: 3_600_000,
  degradedAfterMs: 900_000,
  presence: { policy: 'ignore', unknown: 'run' },
} as const;

/** R4: the widest pacing span (background spacing); older download stamps decide nothing. */
const STAMP_KEEP_MS = 61_000;

/**
 * Amendment 11.12.2026 (S8 R27 amendment, approved): how long a league with no stored pass whose Currency answers
 * empty is retried at the pass hold's cadence before its empty answers count as failed ticks again.
 */
const UNLISTED_CAP_MS = 14_400_000;

/** Review W3: the job's status line while a new league's rates are refused (S37 R11). */
const REFUSED_WARNING =
  "poe.ninja's new-league rates refused: more than 2x off the independent rate";

type PassState = ReturnType<typeof newPass>;

type DownloadStep = ReturnType<typeof createDownloadStep>;

type Joined = NonNullable<Awaited<ReturnType<DownloadStep['run']>>['joined']>;

type Priority = 'click' | 'background';

type Log = {
  readonly info: (fields: Readonly<Record<string, unknown>>) => void;
  readonly warn: (fields: Readonly<Record<string, unknown>>) => void;
};

type NinjaJobDeps = {
  /** S10 R2, R3: `ctx.jobs.define`, the job built on the registry's clock, rng and presence under the ninja module. */
  readonly define: (spec: InProcessSpec) => M2Job;
  /** Task 13's clock, built from `ctx.clock` as `{ now: monoMs, setTimer }`: every wait, stamp and hold (R28). */
  readonly clock: MonotonicClock;
  /** Epoch ms: row stamps and a row's age only (R28). */
  readonly wallMs: () => number;
  /** Uniform in [0, 1): the job's jitter. */
  readonly rng: () => number;
  /** The one configured PoE2 league, read per tick (R2). */
  readonly league: () => LeagueId | null;
  /** `ninja.enabled` (R29). */
  readonly enabled: () => boolean;
  /** PoE2 presence: true running, false closed, null unknown (R9). */
  readonly gameRunning: () => boolean | null;
  readonly acquire: (req: BankRequest, signal: AbortSignal) => Promise<Grant>;
  readonly observe: (o: ObserveInput) => unknown;
  /** `ctx.trade.ninja`, null = none built (spec Q12). */
  readonly transport: TradeTransport | null;
  readonly archive: {
    readonly appendAnswer: (
      stream: string,
      answer: ArchiveAnswer,
      signal: AbortSignal,
    ) => Promise<Result<ArchiveRef, ArchiveFailure>>;
  };
  readonly store: Pick<NinjaStore, 'insertPass' | 'newest'>;
  /** X23: absent = an empty map (Task 18 Seam). */
  readonly tradeTagToRefName?: () => ReadonlyMap<CurrencyId, string>;
  readonly newId: () => string;
  readonly logger: Log;
  /** S37 R11 (10.12.2026): the pass store's independent rate of a new league; 
ull = not checked (review W10). */
  readonly independentRate: ((league: LeagueId) => number | null) | null;
  /** S16 A16: the game's league epoch (the settings module's peer); absent = none. */
  readonly notBeforeMs: () => number | null;
};

/** The pass under way: its league, state, first send and the answers that joined it. */
type UnderWay = {
  readonly league: LeagueId;
  readonly pass: PassState;
  readonly firstGrantMonoMs: number | null;
  readonly joined: readonly Joined[];
  /** S17 R14: the types this pass logged as drifted, dropped with the pass. */
  readonly drifted: readonly NinjaType[];
};

type JobState = {
  underWay: UnderWay | null;
  /** Monotonic send stamps of the last 61000 ms (R4). */
  stamps: number[];
  /** The league whose Currency first answered empty with no stored pass, and when (monotonic); in memory only. */
  unlisted: {
    readonly league: LeagueId;
    readonly sinceMonoMs: number;
    /** The cap was reached and logged. */
    readonly capped: boolean;
  } | null;
  /**
   * Review W3: the league whose new-league rate was refused last, until a pass of it stores. Part D: no new pass of it
   * starts before untilMonoMs (REFUSED_HOLD_MS after the refusal).
   */
  refused: { readonly league: LeagueId; readonly untilMonoMs: number } | null;
};

type Parts = {
  readonly deps: NinjaJobDeps;
  readonly state: JobState;
  readonly runtime: ReturnType<typeof createNinjaRuntime>;
  readonly step: DownloadStep;
  readonly passStore: ReturnType<typeof createPassStore>;
  readonly standingDown: () => boolean;
};

const IDLE = { state: 'idle', waitMs: null } as const;

const emptyTags = (): ReadonlyMap<CurrencyId, string> => new Map<CurrencyId, string>();

/** Review W1: an unlisted league retried at the pass hold (before its cap) is no download under way. */
const retryingUnlisted = (parts: Parts, league: LeagueId): boolean => {
  const mark = parts.state.unlisted;
  return mark?.league === league && !mark.capped;
};

/** R19: a fill is under way while the pass has no Currency body; its wait is the hold left. */
const fillOf = (parts: Parts, league: LeagueId) => {
  if (parts.standingDown()) {
    return { state: 'standing-down', waitMs: null } as const;
  }
  const u = parts.state.underWay;
  if (u === null || u.league !== league || u.joined.some((j) => j.type === 'Currency')) {
    return IDLE;
  }
  if (retryingUnlisted(parts, league)) {
    return { state: 'unlisted', waitMs: null } as const;
  }
  const now = parts.deps.clock.now();
  const next = nextType(u.pass, now);
  const holdLeftMs = typeof next === 'object' && next.wait === 'hold' ? next.untilMs - now : 0;
  return { state: 'under-way', waitMs: holdLeftMs } as const;
};

/** R2, R8, R9: the pass under way is dropped unstored; held rates no row holds are logged (R31). */
const dropPass = (parts: Parts, why: string): void => {
  const u = parts.state.underWay;
  if (u !== null) {
    const { logger } = parts.deps;
    logger.info({ event: 'ninja.pass-dropped', league: u.league, why });
    // A held body is in memory only while no row holds it: onStored drops it first.
    const held = parts.runtime.dropHeld(u.league);
    if (held !== null) {
      logger.warn({
        event: 'ninja.held-dropped',
        league: held.league,
        downloadedMs: held.downloadedMs,
        bodySha256: held.table.currencySha256,
      });
    }
  }
  const { state } = parts;
  state.underWay = null;
  parts.passStore.drop();
};

/** R15: a Currency answer serves its rates `held` until a row holds them. */
const holdCurrency = (parts: Parts, league: LeagueId, joined: Joined): void => {
  if (isExaltedQuoted(joined.overview)) {
    // S37 R11, review C1: held rates are never guarded (no history here), so an exalted-quoted Currency serves only
    // from a stored row, after the core guard passed it.
    return;
  }
  const table = derivePriceTable({
    bodies: [joined],
    currencySha256: joined.bodySha256,
    tradeTagToRefName: (parts.deps.tradeTagToRefName ?? emptyTags)(),
    history: [],
  });
  // Review W7: a new league's held rates pass the same check as its stored pass: refused = not held (R1's fallback
  // serves), unconfirmed = held with its warning.
  const checked = parts.passStore.checkHeld(league, table);
  if (checked !== null) {
    parts.runtime.onHeld({ league, downloadedMs: joined.wallMs, table: checked });
  }
};

const joinedWith = (joined: readonly Joined[], next: Joined): Joined[] => [
  ...joined.filter((j) => j.type !== next.type),
  next,
];

/**
 * Amendment 11.12.2026 with S16 A16: the league holds a stored pass of its current economy. A pass downloaded before the
 * league epoch (the new Standard's old rows) priced another economy and counts as none.
 */
const holdsEpochPass = (parts: Parts, league: LeagueId): boolean => {
  const row = parts.runtime.state.newestRow(league);
  return (
    row !== null && row.firstDownloadMs >= (parts.deps.notBeforeMs() ?? Number.NEGATIVE_INFINITY)
  );
};

/** One download's result folded into the pass under way and the pacing stamps. */
const fold = (
  parts: Parts,
  u: UnderWay,
  result: Awaited<ReturnType<DownloadStep['run']>>,
): UnderWay => {
  const sent = result.sentMonoMs;
  const { state } = parts;
  if (sent !== null) {
    state.stamps = [...state.stamps, sent];
  }
  const { joined } = result;
  if (joined?.type === 'Currency') {
    holdCurrency(parts, u.league, joined);
  }
  // Amendment 11.12.2026: an empty Currency of a league with no stored pass joins nothing, so it starts no hour of the
  // pass (R8): the pass is never dropped as too long while that league is unlisted, and the cadence stays the pass hold.
  const unlisted = result.unlisted && !holdsEpochPass(parts, u.league);
  return {
    league: u.league,
    pass: result.pass,
    firstGrantMonoMs: u.firstGrantMonoMs ?? (unlisted ? null : sent),
    joined: joined === null ? u.joined : joinedWith(u.joined, joined),
    drifted: result.drifted,
  };
};

/**
 * S37 R11, review C1 (and 10.12.2026 for a new league's rate): the pass fails closed; the previous row or the rates
 * fallback keeps serving. Amendment 11.12.2026 (S37 R11 amendment): a new league's refused rate is a read with a refused
 * result, not a failed tick, and the job's status carries it (review W3).
 */
const refusedPass = (
  parts: Parts,
  u: UnderWay,
  answer: 'not-rebased' | 'rate-refused',
): TickOutcome => {
  dropPass(parts, answer);
  if (answer === 'not-rebased') {
    return 'failed';
  }
  const { state } = parts;
  state.refused = { league: u.league, untilMonoMs: parts.deps.clock.now() + REFUSED_HOLD_MS };
  return 'unchanged';
};

/** R27: `stored` a pass stored, `refused` a failed tick, `pending` neither (yielded). */
const submit = (parts: Parts, u: UnderWay): TickOutcome => {
  const answer = parts.passStore.submit(
    { league: u.league, answers: u.joined, missing: missingTypes(u.pass) },
    parts.deps.clock.now(),
  );
  if (answer === 'stored') {
    Object.assign(parts.state, { underWay: null, refused: null });
    return 'changed';
  }
  if (answer === 'not-rebased' || answer === 'rate-refused') {
    return refusedPass(parts, u, answer);
  }
  return answer === 'refused' ? 'failed' : 'yielded';
};

type Run = {
  readonly priority: Priority;
  readonly signal: AbortSignal;
  /** An answer joined earlier in this tick. */
  readonly joinedAny: boolean;
};

/**
 * Amendment 11.12.2026: an empty Currency answer for a league with no stored pass is poe.ninja not listing it yet, not a
 * failure of the host: the tick yields (the 300000 ms pass hold is the retry cadence, no stand-down) until
 * UNLISTED_CAP_MS after the first such answer, then fails as before. A league with a stored pass fails as before.
 */
const unlistedOutcome = (parts: Parts, league: LeagueId): TickOutcome => {
  const { deps, state } = parts;
  if (holdsEpochPass(parts, league)) {
    return 'failed';
  }
  const now = deps.clock.now();
  const mark = state.unlisted?.league === league ? state.unlisted : null;
  if (mark === null) {
    state.unlisted = { league, sinceMonoMs: now, capped: false };
    deps.logger.info({ event: 'ninja.unlisted-retry', league, capMs: UNLISTED_CAP_MS });
    return 'yielded';
  }
  if (now - mark.sinceMonoMs < UNLISTED_CAP_MS) {
    return 'yielded';
  }
  if (!mark.capped) {
    state.unlisted = { ...mark, capped: true };
    deps.logger.warn({ event: 'ninja.unlisted-cap', league, capMs: UNLISTED_CAP_MS });
  }
  return 'failed';
};

/** One step of a tick: store a complete pass, stop at the pacing (R4), or download once (`more` = it joined). */
const stepOnce = async (parts: Parts, u: UnderWay, run: Run): Promise<TickOutcome | 'more'> => {
  const monoMs = parts.deps.clock.now();
  if (nextType(u.pass, monoMs) === 'complete') {
    return submit(parts, u);
  }
  const { state } = parts;
  state.stamps = state.stamps.filter((s) => monoMs - s < STAMP_KEEP_MS);
  if (!pacingAllows(state.stamps, run.priority, monoMs).ok) {
    return 'yielded';
  }
  const result = await parts.step.run(
    { league: u.league, priority: run.priority, pass: u.pass, drifted: u.drifted },
    run.signal,
  );
  state.underWay = fold(parts, u, result);
  if (result.unlisted) {
    return unlistedOutcome(parts, u.league);
  }
  return result.outcome === 'changed' ? 'more' : result.outcome;
};

/** Downloads while the pacing and the pass (R5, R6) allow; a tick that joined an answer is `changed` unless it ends failed. */
const downloadRun = async (parts: Parts, run: Run): Promise<TickOutcome> => {
  const u = parts.state.underWay;
  const step = u === null ? 'unchanged' : await stepOnce(parts, u, run);
  if (step !== 'more') {
    return step === 'failed' || !run.joinedAny ? step : 'changed';
  }
  return run.signal.aborted ? 'changed' : downloadRun(parts, { ...run, joinedAny: true });
};

/** S17 R1: a pass at click asks the exchange types only, the unique types join the next pass at background. */
const newUnderWay = (league: LeagueId, priority: Priority): UnderWay => ({
  league,
  pass: newPass(priority === 'click' ? NINJA_EXCHANGE_TYPES : NINJA_TYPES),
  firstGrantMonoMs: null,
  joined: [],
  drifted: [],
});

/** Part D (amendment 11.12.2026): a refused new league starts no pass for REFUSED_HOLD_MS, a forced run included. */
const refusalHeld = (parts: Parts, league: LeagueId): boolean => {
  const { refused, underWay } = parts.state;
  return (
    underWay === null && refused?.league === league && parts.deps.clock.now() < refused.untilMonoMs
  );
};

const tickOf =
  (parts: Parts) =>
  async (signal: AbortSignal): Promise<TickOutcome> => {
    const { deps, state, runtime } = parts;
    const league = deps.league();
    const u = state.underWay;
    const decision = decideTick(
      {
        league,
        enabled: deps.enabled(),
        newestRow: league === null ? null : runtime.state.newestRow(league),
        underWay: u === null ? null : { league: u.league, firstGrantMonoMs: u.firstGrantMonoMs },
        lastReadMonoMs: league === null ? null : runtime.state.lastReadMonoMs(league),
        gameRunning: deps.gameRunning(),
        notBeforeMs: deps.notBeforeMs() ?? null,
      },
      { monoMs: deps.clock.now(), wallMs: deps.wallMs() },
    );
    if (decision.act === 'drop') {
      dropPass(parts, decision.why);
      return 'unchanged';
    }
    if (decision.act === 'idle' || league === null || refusalHeld(parts, league)) {
      return 'unchanged';
    }
    const priority = decision.priority ?? 'background';
    state.underWay = u ?? newUnderWay(league, priority);
    return downloadRun(parts, { priority, signal, joinedAny: false });
  };

/** The job's tick behind the store read (R30); it first samples PoE2 presence for the league's interest (R9, R33). */
const jobTick = (parts: Parts) => {
  const guarded = guardTick({
    league: parts.deps.league,
    ensureRead: parts.runtime.state.ensureRead,
    tick: tickOf(parts),
  });
  return async (signal: AbortSignal): Promise<TickOutcome> => {
    const league = parts.deps.league();
    if (league !== null) {
      parts.runtime.notePresence(league);
    }
    return guarded(signal);
  };
};

/** The job's tick and its status warning (review W3: a refused new league's rates). */
const specOf = (parts: Parts) => ({
  tick: jobTick(parts),
  warning: () => (parts.state.refused === null ? null : REFUSED_WARNING),
});

/** The job's pass store, writing through the runtime's memo (R10, R13). */
const passStoreOf = (
  deps: NinjaJobDeps,
  runtime: Pick<ReturnType<typeof createNinjaRuntime>, 'onStored' | 'onHeld'>,
) =>
  createPassStore({
    store: deps.store,
    clock: deps.clock,
    wallMs: deps.wallMs,
    ...(deps.tradeTagToRefName === undefined ? {} : { tradeTagToRefName: deps.tradeTagToRefName }),
    onStored: runtime.onStored,
    onHeld: runtime.onHeld,
    logger: deps.logger,
    independentRate: deps.independentRate,
    notBeforeMs: deps.notBeforeMs,
  });

/**
 * The composed job: its view reads answer from memory, `runNow` shares the job's one gate (R16).
 * Nothing runs until `start`; `stop` aborts a download in flight and drops the pass under way.
 */
export const createNinjaJob = (deps: NinjaJobDeps) => {
  const ref: { job: M2Job | null } = { job: null };
  const state: JobState = { underWay: null, stamps: [], unlisted: null, refused: null };
  const holder: { parts: Parts | null } = { parts: null };
  const first = deps.league();
  const runtime = createNinjaRuntime({
    store: deps.store,
    leagues: first === null ? [] : [first],
    clock: deps.clock,
    wallMs: deps.wallMs,
    enabled: deps.enabled,
    gameRunning: deps.gameRunning,
    fillOf: (league) => (holder.parts === null ? IDLE : fillOf(holder.parts, league)),
    runNow: async (o) => (ref.job === null ? 'yielded' : ref.job.runNow(o)),
    notBeforeMs: deps.notBeforeMs,
  });
  const passStore = passStoreOf(deps, runtime);
  const step = createDownloadStep({
    ...deps,
    newestTable: (league) => runtime.state.newestRow(league)?.table ?? null,
  });
  const parts: Parts = {
    deps,
    state,
    runtime,
    step,
    passStore,
    standingDown: () => (ref.job?.status().standDownUntilMs ?? null) !== null,
  };
  holder.parts = parts;
  const job = deps.define({
    ...JOB_SPEC,
    kind: 'in-process',
    enabled: deps.enabled,
    ...specOf(parts),
  });
  ref.job = job;

  return {
    start: job.start,
    /** S10 R14: settles only once the job's own stop settled; the pass under way drops at once. */
    stop: async (): Promise<void> => {
      const stopped = job.stop();
      dropPass(parts, 'stopped');
      await stopped;
    },
    runNow: job.runNow,
    status: job.status,
    view: runtime.view,
    passAgeOf: runtime.state.passAgeMs,
    /** S17 R28: the served row's age when it read a unique type, from memory. */
    uniquesAgeOf: runtime.uniquesAgeOf,
    /** S17 R20, R23: the per-league EE2 blob memo keyed by row id. */
    blobOf: runtime.blobOf,
  };
};

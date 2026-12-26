// The ninja-poe1 job's tick (S23 R25, R26): while PoE1 runs or an ask found no fresh pass, one background `ninja` grant,
// one send of the dense overview, one observe and one archive line in the PoE1 archive at most every 1800000 ms; a 200 that
// splits into a supported block is stored, anything else is logged and leaves the stored pass: createNinjaPoe1Tick.
import { createHash } from 'node:crypto';
import type { LeagueId, Result } from '@exile-workbench/contracts';
import { splitDense } from '@exile-workbench/pricing';
import type { ArchiveAnswer, ArchiveFailure, ArchiveRef } from '@exile-workbench/store';
import {
  exactUtf8,
  keptNinjaHeaders,
  type BankRequest,
  type Grant,
  type MonotonicClock,
  type ObserveInput,
  type TradeTransport,
  type TransportResponse,
} from '@exile-workbench/trade';
import type { TickOutcome } from '@exile-workbench/workers';
import type { StoredDense } from '../../define-module.ts';
import { poe1PassRow, type createPoe1PassStore } from './store-pass.ts';

/** ADR-0003's values for the one PoE1 poe.ninja job: the tick paces itself to R25's window. */
export const NINJA_POE1_JOB_SPEC = {
  name: 'ninja-poe1',
  game: 'poe1',
  intervalMs: 60_000,
  ceilingMs: 300_000,
  jitter: 0.3,
  standDownMs: 3_600_000,
  degradedAfterMs: 3_600_000,
  presence: { policy: 'ignore', unknown: 'run' },
} as const;

/** R25: APT's 31-minute refresh rounded to the spec's window: the send pace and the age an ask finds too old. */
const POE1_PASS_WINDOW_MS = 1_800_000;

const STREAM = 'ninja';
const ORIGIN = 'ninja-poe1';
const OK_STATUS = 200;
type Log = {
  readonly info: (fields: Readonly<Record<string, unknown>>) => void;
  readonly warn: (fields: Readonly<Record<string, unknown>>) => void;
};

export type NinjaPoe1TickDeps = {
  readonly clock: MonotonicClock;
  readonly wallMs: () => number;
  /** `ctx.leagueOf('poe1')`, read per tick. */
  readonly league: () => LeagueId | null;
  /** Presence reports PoE1 running (unknown is not running). */
  readonly poe1Running: () => boolean;
  readonly acquire: (req: BankRequest, signal: AbortSignal) => Promise<Grant>;
  readonly observe: (o: ObserveInput) => unknown;
  /** `ctx.trade.ninja`, null = none built. */
  readonly transport: TradeTransport | null;
  /** The PoE1 file's archive (`archive\poe1\`). */
  readonly archive: {
    readonly appendAnswer: (
      stream: string,
      answer: ArchiveAnswer,
      signal: AbortSignal,
    ) => Promise<Result<ArchiveRef, ArchiveFailure>>;
  };
  readonly passes: ReturnType<typeof createPoe1PassStore>;
  readonly newId: () => string;
  readonly logger: Log;
  /** Requests the job's tick at once: called when an ask flips the mark from clear to set. */
  readonly wake: () => void;
};

/** APT's request (`apt: renderer/src/web/background/Prices.ts:54`). */
export const densePath = (league: LeagueId): string =>
  `/poe1/api/economy/current/dense/overviews?league=${encodeURIComponent(league)}&language=en`;

type Sent = { readonly path: string; readonly sentMonoMs: number };

/** S3 R19: an answer line, or the `body: null` line of a send that brought no answer (a failure or an over-cap body). */
const lineOf = (
  deps: NinjaPoe1TickDeps,
  sent: Sent,
  answer:
    | { readonly response: TransportResponse; readonly text: string | null }
    | { readonly cause: string },
): ArchiveAnswer => {
  const base = {
    v: 1,
    id: deps.newId(),
    ts: deps.wallMs(),
    durationMs: deps.clock.now() - sent.sentMonoMs,
    game: 'poe1',
    origin: ORIGIN,
    method: 'GET',
    url: sent.path,
  } as const;
  if ('cause' in answer) {
    return {
      ...base,
      status: null,
      responseHeaders: {},
      body: null,
      bodyBase64: null,
      bodyBytes: 0,
      outcome: answer.cause,
    };
  }
  const { response, text } = answer;
  return {
    ...base,
    status: response.status,
    responseHeaders: keptNinjaHeaders(response.headers),
    body: text,
    bodyBase64: text === null ? Buffer.from(response.body).toString('base64') : null,
    bodyBytes: response.body.byteLength,
    outcome: response.status === OK_STATUS ? 'ok' : 'http',
  };
};

/** R26: a 200 whose body splits into a supported block is stored; anything else is logged and stores nothing. */
const settle = async (
  deps: NinjaPoe1TickDeps,
  o: {
    readonly league: LeagueId;
    readonly response: TransportResponse;
    readonly text: string | null;
  },
): Promise<TickOutcome> => {
  const { league, response, text } = o;
  const bodySha256 = createHash('sha256').update(response.body).digest('hex');
  if (response.status !== OK_STATUS || text === null || splitDense(text).types.length === 0) {
    deps.logger.warn({ event: 'ninja-poe1.failed', league, status: response.status, bodySha256 });
    return 'failed';
  }
  const stored = await deps.passes.insert({
    ...poe1PassRow({ league, body: text, bodySha256, wallMs: deps.wallMs() }),
    league,
  });
  deps.logger.info({ event: 'ninja-poe1.stored', league, bodySha256, stored });
  return stored ? 'changed' : 'failed';
};

type TickState = { lastSentMs: number | null; wanted: boolean };

/** R25: a league, PoE1 running or an ask's mark, and no send inside the window. */
const isDue = (deps: NinjaPoe1TickDeps, state: TickState): boolean =>
  (deps.poe1Running() || state.wanted) &&
  (state.lastSentMs === null || deps.clock.now() - state.lastSentMs >= POE1_PASS_WINDOW_MS);

type Exchanged = {
  readonly answer:
    | Awaited<ReturnType<TradeTransport['send']>>
    | { readonly ok: false; readonly error: { readonly cause: 'network' } };
  readonly line: ArchiveAnswer;
  readonly text: string | null;
};

/** One send, observed once, with its archive line (S3 R19's `body: null` one when no answer came). */
const exchange = async (
  deps: NinjaPoe1TickDeps,
  o: { readonly path: string; readonly transport: TradeTransport; readonly signal: AbortSignal },
): Promise<Exchanged> => {
  const sent = { path: o.path, sentMonoMs: deps.clock.now() };
  const answer = await o.transport
    .send({ method: 'GET', path: o.path, body: null }, o.signal)
    .catch(() => ({ ok: false, error: { cause: 'network' } }) as const);
  deps.observe({
    identity: o.transport.identity.id,
    family: 'ninja',
    spender: 'own',
    origin: ORIGIN,
    priority: 'background',
    status: answer.ok ? answer.value.status : null,
    headers: answer.ok ? answer.value.headers : {},
  });
  const text = answer.ok ? exactUtf8(answer.value.body) : null;
  const line = answer.ok
    ? lineOf(deps, sent, { response: answer.value, text })
    : lineOf(deps, sent, { cause: answer.error.cause });
  return { answer, line, text };
};

/** R26: archived before anything is stored; a failed send or a failed line stores nothing. */
const send = async (
  deps: NinjaPoe1TickDeps,
  o: {
    readonly league: LeagueId;
    readonly transport: TradeTransport;
    readonly signal: AbortSignal;
  },
): Promise<TickOutcome> => {
  const { answer, line, text } = await exchange(deps, { ...o, path: densePath(o.league) });
  const appended = await deps.archive.appendAnswer(STREAM, line, o.signal);
  if (!answer.ok) {
    deps.logger.warn({ event: 'ninja-poe1.failed', league: o.league, cause: answer.error.cause });
    return 'failed';
  }
  if (!appended.ok) {
    deps.logger.warn({ event: 'ninja-poe1.failed', league: o.league, cause: 'archive' });
    return 'failed';
  }
  return settle(deps, { league: o.league, response: answer.value, text });
};

/** The bank's grant at `background` on the `ninja` family; a refusal yields the tick. */
const granted = async (
  deps: NinjaPoe1TickDeps,
  o: {
    readonly league: LeagueId;
    readonly transport: TradeTransport;
    readonly signal: AbortSignal;
  },
): Promise<boolean> => {
  const grant = await deps.acquire(
    { identity: o.transport.identity.id, family: 'ninja', priority: 'background', origin: ORIGIN },
    o.signal,
  );
  if (grant.kind !== 'granted') {
    deps.logger.info({ event: 'ninja-poe1.refused', league: o.league, reason: grant.kind });
  }
  return grant.kind === 'granted';
};

/**
 * The tick and the ask's reader: `asked(league)` answers the stored pass to a PoE1 ask and marks it wanted when there is
 * none or it is older than the window; the next due tick downloads even with PoE1 closed, and a stored pass clears the
 * mark. A status read takes the pass store's `latest`, which never marks.
 */
export const createNinjaPoe1Tick = (deps: NinjaPoe1TickDeps) => {
  const state: TickState = { lastSentMs: null, wanted: false };
  const tick = async (signal: AbortSignal): Promise<TickOutcome> => {
    const league = deps.league();
    const { transport } = deps;
    if (league === null || transport === null || !isDue(deps, state)) {
      return 'unchanged';
    }
    const o = { league, transport, signal };
    if (!(await granted(deps, o))) {
      return 'yielded';
    }
    state.lastSentMs = deps.clock.now();
    const outcome = await send(deps, o);
    state.wanted = state.wanted && outcome !== 'changed';
    return outcome;
  };
  const asked = (league: LeagueId): StoredDense | null => {
    const stored = deps.passes.latest(league);
    if (stored === null || deps.wallMs() - stored.ts >= POE1_PASS_WINDOW_MS) {
      const flipped = !state.wanted;
      state.wanted = true;
      // Only the flip requests a tick: a set mark already waits for one (a refused grant keeps it, the scheduler's gap retries).
      if (flipped) {
        deps.wake();
      }
    }
    return stored;
  };
  return { tick, asked };
};

type TickFn = (signal: AbortSignal) => Promise<TickOutcome>;

/**
 * The tick under its job (S23 R25): `define` builds the job over the tick, and an ask that flips the mark requests the
 * tick at once through the job's `request` (the scheduler's one gate: a run in flight answers `running`, the mark stays
 * for the next tick), so a backed-off gap never delays the first download.
 */
export const createNinjaPoe1Job = <
  J extends { readonly request: (o: { readonly force: boolean }) => unknown },
>(
  deps: Omit<NinjaPoe1TickDeps, 'wake'>,
  define: (tick: TickFn) => J,
): { readonly job: J; readonly asked: (league: LeagueId) => StoredDense | null } => {
  const slot: { job: J | null } = { job: null };
  const { tick, asked } = createNinjaPoe1Tick({
    ...deps,
    wake: () => {
      slot.job?.request({ force: false });
    },
  });
  slot.job = define(tick);
  return { job: slot.job, asked };
};

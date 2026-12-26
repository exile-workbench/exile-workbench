// One poe.ninja download of the ninja job (S8 R3, R7, R10, R28, S17 R1, R2, R6, R14): one acquire, one send, one observe, the
// archive line, then the check; an exchange or unique type alike, an empty answer over a memo row with lines logged as type drift.
import { createHash } from 'node:crypto';
import {
  isUniqueType,
  type LeagueId,
  type NinjaExchangeOverview,
  type NinjaExchangeType,
  type NinjaPriceTable,
  type NinjaStashOverview,
  type NinjaType,
  type NinjaUniqueType,
  type Result,
} from '@exile-workbench/contracts';
import {
  checkAnswer,
  newPass,
  type AnswerFailure,
  ninjaExchangePath,
  nextType,
  recordAnswer,
  recordFailure,
} from '@exile-workbench/pricing';
import type { ArchiveAnswer, ArchiveFailure, ArchiveRef } from '@exile-workbench/store';
import {
  exactUtf8,
  keptNinjaHeaders,
  type BankRequest,
  type Grant,
  type MonotonicClock,
  type ObserveInput,
  type TradeTransport,
  type TransportFailure,
  type TransportRequest,
  type TransportResponse,
} from '@exile-workbench/trade';

const STREAM = 'ninja';
const ORIGIN = 'ninja';
const OK_STATUS = 200;

type PassState = ReturnType<typeof newPass>;

type StepLog = {
  readonly info: (fields: Readonly<Record<string, unknown>>) => void;
  readonly warn: (fields: Readonly<Record<string, unknown>>) => void;
};

type DownloadDeps = {
  /** S2's acquire on the `ninja` family. */
  readonly acquire: (req: BankRequest, signal: AbortSignal) => Promise<Grant>;
  readonly observe: (o: ObserveInput) => unknown;
  /** `ctx.trade.ninja`: the poe.ninja transport, null = none built (spec Q12). */
  readonly transport: TradeTransport | null;
  readonly archive: {
    readonly appendAnswer: (
      stream: string,
      answer: ArchiveAnswer,
      signal: AbortSignal,
    ) => Promise<Result<ArchiveRef, ArchiveFailure>>;
  };
  /** The job's monotonic clock: every wait, stamp and the timeout (R28). */
  readonly clock: MonotonicClock;
  /** The wall clock adapter: the archive line's `ts` and the answer's wall stamp only. */
  readonly wallMs: () => number;
  readonly newId: () => string;
  readonly logger: StepLog;
  /** S17 R14: the league's newest stored table (the memo), null with none; absent = none. */
  readonly newestTable?: (league: LeagueId) => NinjaPriceTable | null;
};

type DownloadInput = {
  readonly league: LeagueId;
  readonly priority: 'click' | 'background';
  readonly pass: PassState;
  /** S17 R14: the types this pass already logged as drifted; absent = none. */
  readonly drifted?: readonly NinjaType[];
};

/** A checked body with its type: an exchange overview or a unique type's stash overview. */
type PassBody =
  | { readonly type: NinjaExchangeType; readonly overview: NinjaExchangeOverview }
  | { readonly type: NinjaUniqueType; readonly overview: NinjaStashOverview };

/** An answer that joined the pass: what a stored row points at and splices. */
type Joined = PassBody & {
  readonly body: string;
  readonly ref: ArchiveRef;
  readonly bodySha256: string;
  /** Wall ms when it arrived: the first one is the row's `first_download_ms` candidate (R8). */
  readonly wallMs: number;
};

type DownloadResult = {
  readonly pass: PassState;
  readonly outcome: 'changed' | 'unchanged' | 'yielded' | 'failed';
  /** Lower-case hex sha256 of the body archived, null when none was. */
  readonly bodySha256: string | null;
  readonly joined: Joined | null;
  /** The monotonic time of the send, the job's pacing stamp (R4); null when nothing was sent. */
  readonly sentMonoMs: number | null;
  /** S17 R14: the pass's drifted types after this step. */
  readonly drifted: readonly NinjaType[];
  /** S8 edge case: Currency answered 200 with no lines, poe.ninja does not list the league (yet). */
  readonly unlisted: boolean;
};

/** R3: the job asks the bank nothing before this monotonic time (its last `retryAfterMs`). */
type Blocked = {
  readonly untilMs: () => number;
  readonly block: (untilMs: number) => void;
};

type Sent = Result<TransportResponse, TransportFailure>;

/** One download in flight: its type, request and send stamp. */
type InFlight = {
  readonly type: NinjaType;
  readonly request: TransportRequest;
  readonly sentMonoMs: number;
};

const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const sendFailure = (cause: TransportFailure['cause'], detail: string): Sent => ({
  ok: false,
  error: { kind: 'transport', cause, status: null, detail, retryAfterMs: null },
});

const driftedOf = (input: DownloadInput): readonly NinjaType[] => input.drifted ?? [];

const idle = (input: DownloadInput, outcome: 'unchanged' | 'yielded'): DownloadResult => ({
  pass: input.pass,
  outcome,
  bodySha256: null,
  joined: null,
  sentMonoMs: null,
  drifted: driftedOf(input),
  unlisted: false,
});

const failed = (
  deps: DownloadDeps,
  input: DownloadInput,
  o: InFlight & { readonly bodySha256: string | null; readonly unlisted?: boolean },
): DownloadResult => ({
  pass: recordFailure(input.pass, o.type, deps.clock.now()),
  outcome: 'failed',
  bodySha256: o.bodySha256,
  joined: null,
  sentMonoMs: o.sentMonoMs,
  drifted: driftedOf(input),
  unlisted: o.unlisted ?? false,
});

/** One send; the poe.ninja transport owns the NINJA_TIMEOUT_MS deadline, the byte cap and the caller's abort (R7). */
const sendCaught = async (
  transport: TradeTransport,
  o: { readonly request: TransportRequest; readonly signal: AbortSignal },
): Promise<Sent> =>
  transport
    .send(o.request, o.signal)
    .catch((error: unknown) =>
      sendFailure('network', error instanceof Error ? error.name : 'unknown'),
    );

/** R3: one acquire at the job's priority; a refusal blocks the next acquire for its `retryAfterMs`. */
const admitted = async (
  deps: DownloadDeps,
  blocked: Blocked,
  o: {
    readonly input: DownloadInput;
    readonly transport: TradeTransport;
    readonly signal: AbortSignal;
  },
): Promise<boolean> => {
  const grant = await deps.acquire(
    {
      identity: o.transport.identity.id,
      family: 'ninja',
      priority: o.input.priority,
      origin: ORIGIN,
    },
    o.signal,
  );
  if (grant.kind === 'granted') {
    return true;
  }
  const refused = grant.kind === 'refused' ? grant : null;
  if (refused !== null) {
    blocked.block(deps.clock.now() + refused.retryAfterMs);
  }
  deps.logger.info({
    event: 'ninja.refused',
    league: o.input.league,
    reason: refused?.reason ?? 'stopped',
    retryAfterMs: refused?.retryAfterMs ?? null,
  });
  return false;
};

const archiveLine = (
  deps: DownloadDeps,
  o: InFlight & { readonly response: TransportResponse; readonly text: string | null },
): ArchiveAnswer => ({
  v: 1,
  id: deps.newId(),
  ts: deps.wallMs(),
  durationMs: deps.clock.now() - o.sentMonoMs,
  game: 'poe2',
  origin: ORIGIN,
  method: o.request.method,
  url: o.request.path,
  status: o.response.status,
  responseHeaders: keptNinjaHeaders(o.response.headers),
  body: o.text,
  bodyBase64: o.text === null ? Buffer.from(o.response.body).toString('base64') : null,
  bodyBytes: o.response.body.byteLength,
  outcome: o.response.status === OK_STATUS ? 'ok' : 'http',
});

/** R7, S17 R2: the answer checked as its type's overview, paired with its type. */
const checkedBody = (
  type: NinjaType,
  answer: { readonly status: number; readonly body: string },
): Result<PassBody, AnswerFailure> => {
  if (isUniqueType(type)) {
    const checked = checkAnswer(type, answer);
    return checked.ok ? { ok: true, value: { type, overview: checked.value } } : checked;
  }
  const checked = checkAnswer(type, answer);
  return checked.ok ? { ok: true, value: { type, overview: checked.value } } : checked;
};

/** S17 R14: the memo row's lines of the type, in its lines and its uniques. */
const linesOfType = (table: NinjaPriceTable, type: NinjaType): number =>
  Object.values(table.lines).filter((line) => line.type === type).length +
  Object.values(table.uniques)
    .flat()
    .filter((line) => line.type === type).length;

/** S17 R14: an empty answer over a memo row holding lines of its type is logged once per type per pass; it still joins. */
const noteDrift = (
  deps: DownloadDeps,
  input: DownloadInput,
  body: PassBody,
): readonly NinjaType[] => {
  const drifted = driftedOf(input);
  if (body.overview.lines.length > 0 || body.type === 'Currency' || drifted.includes(body.type)) {
    return drifted;
  }
  const table = deps.newestTable?.(input.league) ?? null;
  const lastLines = table === null ? 0 : linesOfType(table, body.type);
  if (lastLines === 0) {
    return drifted;
  }
  deps.logger.warn({ event: 'ninja.type-drift', league: input.league, type: body.type, lastLines });
  return [...drifted, body.type];
};

/** R7 after R10: only a durable line that checks joins the pass. */
const join = (
  deps: DownloadDeps,
  input: DownloadInput,
  o: InFlight & {
    readonly response: TransportResponse;
    readonly text: string | null;
    readonly ref: ArchiveRef;
    readonly bodySha256: string;
  },
): DownloadResult => {
  const checked = checkedBody(o.type, { status: o.response.status, body: o.text ?? '' });
  if (!checked.ok || o.text === null) {
    const cause = checked.ok ? 'not-utf8' : checked.error.kind;
    deps.logger.warn({ event: 'ninja.failed', type: o.type, cause, bodySha256: o.bodySha256 });
    // A no-lines check failure implies a 200 (a non-200 fails as `status` first).
    return failed(deps, input, { ...o, unlisted: o.type === 'Currency' && cause === 'no-lines' });
  }
  const { type, bodySha256 } = o;
  const drifted = noteDrift(deps, input, checked.value);
  deps.logger.info({ event: 'ninja.downloaded', league: input.league, type, bodySha256 });
  return {
    pass: recordAnswer(input.pass, { type, monoMs: deps.clock.now(), bodySha256 }),
    outcome: 'changed',
    bodySha256,
    joined: {
      ...checked.value,
      body: o.text,
      ref: o.ref,
      bodySha256,
      wallMs: deps.wallMs(),
    },
    sentMonoMs: o.sentMonoMs,
    drifted,
    unlisted: false,
  };
};

/** R10: an answer is archived on arrival, valid or not. Over the cap the transport answers `too-large`, so nothing reaches here. */
const settleAnswer = async (
  deps: DownloadDeps,
  input: DownloadInput,
  o: InFlight & { readonly response: TransportResponse; readonly signal: AbortSignal },
): Promise<DownloadResult> => {
  const { response, type } = o;
  const text = exactUtf8(response.body);
  const appended = await deps.archive.appendAnswer(
    STREAM,
    archiveLine(deps, { ...o, text }),
    o.signal,
  );
  if (!appended.ok) {
    // A row points only at a durable line (R10): an unarchived answer never joins.
    deps.logger.warn({
      event: 'ninja.failed',
      type,
      cause: 'archive',
      detail: appended.error.cause,
    });
    return failed(deps, input, { ...o, bodySha256: null });
  }
  return join(deps, input, {
    ...o,
    text,
    ref: appended.value,
    bodySha256: sha256Hex(response.body),
  });
};

/** One send through the transport, observed once (status null and no headers when none came). */
const download = async (
  deps: DownloadDeps,
  blocked: Blocked,
  o: {
    readonly input: DownloadInput;
    readonly transport: TradeTransport;
    readonly type: NinjaType;
    readonly signal: AbortSignal;
  },
): Promise<DownloadResult> => {
  const { input, transport, type, signal } = o;
  const request: TransportRequest = {
    method: 'GET',
    path: ninjaExchangePath(input.league, type),
    body: null,
  };
  const flight = { type, request, sentMonoMs: deps.clock.now() };
  const sent = await sendCaught(transport, { request, signal });
  // S2 R20: every request handed to the transport is observed, status null when no answer came.
  deps.observe({
    identity: transport.identity.id,
    family: 'ninja',
    spender: 'own',
    origin: ORIGIN,
    priority: input.priority,
    status: sent.ok ? sent.value.status : null,
    headers: sent.ok ? sent.value.headers : {},
  });
  if (!sent.ok) {
    deps.logger.warn({ event: 'ninja.failed', type, cause: sent.error.cause });
    return failed(deps, input, { ...flight, bodySha256: null });
  }
  return settleAnswer(deps, input, { ...flight, response: sent.value, signal });
};

/** The type to download now, or why nothing is asked: a hold, a type wait, the bank's retryAfterMs (R27 yielded). */
const typeDue = (
  input: DownloadInput,
  o: { readonly blocked: Blocked; readonly monoMs: number },
): NinjaType | 'unchanged' | 'yielded' => {
  const next = nextType(input.pass, o.monoMs);
  if (next === 'complete') {
    return 'unchanged';
  }
  return typeof next !== 'string' || o.monoMs < o.blocked.untilMs() ? 'yielded' : next;
};

const runStep = async (
  deps: DownloadDeps,
  blocked: Blocked,
  o: { readonly input: DownloadInput; readonly signal: AbortSignal },
): Promise<DownloadResult> => {
  const { input, signal } = o;
  const type = typeDue(input, { blocked, monoMs: deps.clock.now() });
  if (type === 'unchanged' || type === 'yielded') {
    return idle(input, type);
  }
  const { transport } = deps;
  if (transport === null) {
    // Spec Q12: no ninja transport is an absent bank peer, `stopped`.
    deps.logger.info({ event: 'ninja.refused', league: input.league, reason: 'stopped' });
    return idle(input, 'yielded');
  }
  if (!(await admitted(deps, blocked, { input, transport, signal }))) {
    return idle(input, 'yielded');
  }
  return download(deps, blocked, { input, transport, type, signal });
};

/** The job's download step; it keeps only the bank's last `retryAfterMs` between runs. */
export const createDownloadStep = (deps: DownloadDeps) => {
  const state = { untilMs: Number.NEGATIVE_INFINITY };
  const blocked: Blocked = {
    untilMs: () => state.untilMs,
    block: (untilMs) => {
      state.untilMs = untilMs;
    },
  };
  return {
    run: async (input: DownloadInput, signal: AbortSignal): Promise<DownloadResult> =>
      runStep(deps, blocked, { input, signal }),
  };
};

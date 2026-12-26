// The single-request pipeline (S3 R4, R8, R9, R16-R18, R20, R21): the only place that calls `acquire`,
// `send`, `observe` and the archive append, once each per request.
import { TRADE_PATH_FAMILY } from '@exile-workbench/contracts';
import type { Family, Game, LeagueId, Priority, QueryId, Result } from '@exile-workbench/contracts';
import type {
  AcquireHooks,
  BankLog,
  BankRequest,
  Grant,
  MonotonicClock,
  ObserveInput,
  TradeTransport,
  TransportFailure,
  TransportRequest,
  TransportResponse,
  WallClock,
} from '../bank/types.ts';
import { sessionValueProblem } from '../session/rules.ts';
import type { SessionSource } from '../session/types.ts';
import { appendTimed, type AppendTradeRecord } from './append-timed.ts';
import { candidatesFor, type TransportChooser } from './choose.ts';
import { classify, type ClassifiedAs } from './classify.ts';
import { retriesOnHome } from './home-retry.ts';
import { judge, type Judged } from './judge.ts';
import { sendTimed, transportFailure, type Sent } from './send-timed.ts';
import { buildRecord, withoutSecrets } from './record.ts';
import type { ClientState } from './state.ts';
import type { ArchiveRef, ClientError, Parsed, Refused, SendKind, Withdrawable } from './types.ts';
import { bankRefusalReason, isRequestKind } from './types.ts';

/**
 * R17: a request times out this long after it is handed to the transport. Verified live: not yet
 * (source: the old client's `TradeEgressPolicy.cs:26-28`).
 */
export const REQUEST_TIMEOUT_MS = 30_000;

export type AcquireGrant = (
  req: BankRequest,
  signal: AbortSignal,
  hooks?: AcquireHooks,
) => Promise<Grant>;
export type ObserveAnswer = (o: ObserveInput) => void;

export type SendDeps = {
  readonly acquire: AcquireGrant;
  readonly observe: ObserveAnswer;
  /** The transport the root built (S2 X14): home, every request's default. */
  readonly transport: TradeTransport;
  /** S27 R15: the other transports a chooser may name. Absent = none. */
  readonly others?: readonly TradeTransport[];
  /** S27 R15: absent = every request goes on `transport`. */
  readonly choose?: TransportChooser;
  readonly session: SessionSource;
  readonly appendRecord: AppendTradeRecord;
  readonly state: ClientState;
  /** `mono` times everything, `wall` stamps the record's `ts` only. */
  readonly clock: { readonly mono: MonotonicClock; readonly wall: WallClock };
  /** A unique record id per sent request. */
  readonly rng: () => string;
  /** The User-Agent home's transport sends (R2), for the record's request headers. */
  readonly userAgent: string;
  readonly log: Pick<BankLog, 'warn'>;
  /** S22 R7 (D-S22-4): the game of every record; absent = `poe2`, as every trade2 caller builds it. */
  readonly game?: Game;
};

export type SendSpec<K extends SendKind> = {
  readonly kind: K;
  readonly priority: Priority;
  readonly origin: string;
  /** Cancels the whole request (R16). */
  readonly signal: AbortSignal;
  /** Aborts only a waiting acquire; once granted, only `signal` cancels (Task 9, AC30). */
  readonly acquireSignal?: AbortSignal;
  /** S21 R12: the bank's admission hooks, handed to acquire. */
  readonly hooks?: AcquireHooks;
  /** A validated request (R7): the path built by `paths.ts`, the body exact. */
  readonly request: TransportRequest;
  readonly league: LeagueId | null;
  readonly queryId: QueryId | null;
  readonly parentId: string | null;
  readonly chunk: { readonly index: number; readonly of: number } | null;
  /**
   * R13: told a failed answer as soon as the bank has observed it, before the archive is awaited, so a stop reaches the
   * acquires that observe may release. Not told of an attempt home is asked once more for.
   */
  readonly onError?: (error: ClientError) => void;
  /** S27 R16: the body names the user's own account, so the request leaves from home only. Required: no caller forgets it. */
  readonly namesOwnAccount: boolean;
};

/** One sent request's outcome, for any parsed answer type. */
export type SendOutcomeAs<A> = {
  readonly result: Result<A, ClientError>;
  readonly archived: ArchiveRef | null;
  readonly recordId: string | null;
  /** S27 R17: another identity's attempt ended in a way home is asked once more for. */
  readonly retried: boolean;
};

export type SendOutcome<K extends SendKind> = SendOutcomeAs<Parsed<K>>;

// The four path-named kinds take the table the extension's tap shares (S32 R11), the rest are booked here.
const FAMILY: Readonly<Record<SendKind, Family>> = {
  ...TRADE_PATH_FAMILY,
  leagues: 'trade-data',
  'trade-data': 'trade-data',
  // S16 R24: no account family exists, the read rides the leagues' family.
  account: 'trade-data',
  stash: 'stash-items',
  // S35 R2: get-items is metered with the stash endpoint, the list and the passives on the character family.
  'character-list': 'character',
  'character-items': 'stash-items',
  'character-passives': 'character',
} as const;

export const familyOf = (kind: SendKind): Family => FAMILY[kind];

const ACCEPT = 'application/json';
/** S22 R7: deps of no game are PoE2's. */
const DEFAULT_GAME = 'poe2';
/** S27 R17: the record of a non-home transport that names no User-Agent: never home's. */
const UNKNOWN_AGENT = 'unknown';

const unsent = <A>(error: ClientError): SendOutcomeAs<A> => ({
  result: { ok: false, error },
  archived: null,
  recordId: null,
  retried: false,
});

const refused = (
  reason: Refused['reason'],
  detail: string,
  retryAfterMs: number | null = null,
): Refused => ({ kind: 'refused', reason, retryAfterMs, detail });

/** S21 R12: a call's bank hooks as a SendSpec member, absent when it has none. */
export const hooksOf = (input: Withdrawable): { readonly hooks?: AcquireHooks } =>
  input.onAdmitted === undefined && input.onGranted === undefined
    ? {}
    : {
        hooks: {
          ...(input.onAdmitted === undefined ? {} : { onAdmitted: input.onAdmitted }),
          ...(input.onGranted === undefined ? {} : { onGranted: input.onGranted }),
        },
      };

/** The one aborted failure every client path returns (R16). */
export const abortedFailure = (detail: string): TransportFailure =>
  transportFailure('aborted', detail);

/** Read through a call: the signal may abort across an await, after the entry check. */
const isAborted = (signal: AbortSignal): boolean => signal.aborted;

/** The request was withdrawn: no further grant is asked for it. */
const isDone = <K extends SendKind>(spec: SendSpec<K>): boolean =>
  spec.signal.aborted || spec.acquireSignal?.aborted === true;

/** R4: the refusal names the broken rule, never the value. */
const sessionRefusal = async (session: SessionSource): Promise<Refused | null> => {
  const read = await session();
  if (!read.ok) {
    return refused('no-session', 'session missing');
  }
  const problem = sessionValueProblem(read.value);
  return problem === null ? null : refused('no-session', `session value breaks rule ${problem}`);
};

/** The transport whose grant was given, or the error the call returns without sending. */
type Granted = Result<TradeTransport, ClientError>;
type Candidates = ReturnType<typeof candidatesFor>;

/** The transports to ask, and the hooks the bank runs for the grant. */
type Asking = { readonly candidates: Candidates; readonly hooks: AcquireHooks | undefined };

const notGranted = (error: ClientError): Granted => ({ ok: false, error });

/** S27 R16: the transports to ask, in order; the one call of the request's chooser. */
const candidatesOf = <K extends SendKind>(deps: SendDeps, spec: SendSpec<K>): Candidates => {
  const kind: SendKind = spec.kind;
  // S35 R2, X97: the character window stays on the default identity; no chooser is asked.
  if (!isRequestKind(kind)) {
    return [deps.transport];
  }
  return candidatesFor({
    kind,
    family: FAMILY[spec.kind],
    priority: spec.priority,
    origin: spec.origin,
    game: deps.game ?? DEFAULT_GAME,
    namesOwnAccount: spec.namesOwnAccount,
    chooser: deps.choose,
    // Home last: no other transport ever stands under its id.
    held: new Map([...(deps.others ?? []), deps.transport].map((t) => [t.identity.id, t])),
    home: deps.transport,
  });
};

/** S27 R17: home's session is checked only when home is asked; another identity's cookie is its transport's own. */
const homeRefusal = async (deps: SendDeps, asked: TradeTransport): Promise<Refused | null> =>
  asked === deps.transport ? sessionRefusal(deps.session) : null;

/** R8, R16: a grant, or the error the call returns without sending. S27 R17: the bank's refusal asks the second candidate once. */
const grantFor = async <K extends SendKind>(
  deps: SendDeps,
  spec: SendSpec<K>,
  { candidates: [first, second], hooks }: Asking,
): Promise<Granted> => {
  // R13: after a stop no further grant is asked.
  if (spec.acquireSignal?.aborted === true) {
    return notGranted(transportFailure('aborted', 'stopped before a grant'));
  }
  const signal =
    spec.acquireSignal === undefined
      ? spec.signal
      : AbortSignal.any([spec.signal, spec.acquireSignal]);
  const ask = async (transport: TradeTransport): Promise<Grant> =>
    deps.acquire(
      {
        identity: transport.identity.id,
        family: FAMILY[spec.kind],
        priority: spec.priority,
        origin: spec.origin,
      },
      signal,
      hooks,
    );
  let transport = first;
  let grant = await ask(first);
  if (grant.kind === 'refused' && second !== undefined && !signal.aborted) {
    const noSession = await homeRefusal(deps, second);
    if (noSession !== null) {
      return notGranted(noSession);
    }
    transport = second;
    grant = await ask(second);
  }
  if (grant.kind === 'granted') {
    return { ok: true, value: transport };
  }
  if (grant.kind === 'refused') {
    return notGranted(refused(bankRefusalReason(grant.reason), grant.reason, grant.retryAfterMs));
  }
  return notGranted(
    signal.aborted
      ? transportFailure('aborted', 'aborted while waiting for a grant')
      : refused('stopped', 'the bank is stopped'),
  );
};

/** R4, R16, R21, R8 in order: every check that refuses before anything is sent. `only` = the one transport to ask (S27 R17's retry). */
const preflight = async <K extends SendKind>(
  deps: SendDeps,
  spec: SendSpec<K>,
  only?: TradeTransport,
): Promise<Granted> => {
  if (spec.signal.aborted) {
    return notGranted(transportFailure('aborted', 'aborted before a grant'));
  }
  // S21 R12: the admission hooks ran for the first grant, so a retry has none.
  const asking: Asking =
    only === undefined
      ? { candidates: candidatesOf(deps, spec), hooks: spec.hooks }
      : { candidates: [only], hooks: undefined };
  const noSession = await homeRefusal(deps, asking.candidates[0]);
  if (noSession !== null) {
    return notGranted(noSession);
  }
  const archiveDown = await deps.state.archiveGate(spec.priority, spec.signal);
  if (archiveDown !== null) {
    return notGranted(archiveDown);
  }
  // The signal may abort while the session or the archive gate is awaited.
  if (isAborted(spec.signal)) {
    return notGranted(transportFailure('aborted', 'aborted before a grant'));
  }
  return grantFor(deps, spec, asking);
};

/** R9: every answer is observed once, with `status: null` when none came. */
const observeSent = (deps: SendDeps, spec: SendSpec<SendKind>, sent: Sent): void => {
  deps.observe({
    identity: deps.transport.identity.id,
    family: FAMILY[spec.kind],
    spender: 'own',
    origin: spec.origin,
    priority: spec.priority,
    status: sent.ok ? sent.value.status : sent.error.status,
    headers: sent.ok ? sent.value.headers : (sent.error.headers ?? {}),
  });
};

const tradeErrorClass = (
  error: ClientError | null,
): Extract<ClientError, { kind: 'trade-error' }>['class'] | null =>
  error?.kind === 'trade-error' ? error.class : null;

/** Search and exchange record the answer's id; fetch records the id it sent. */
const recordQueryId = <K extends SendKind, A extends object | string>(
  spec: SendSpec<K>,
  judged: Judged<A>,
): QueryId | null => {
  if (spec.queryId !== null || !judged.result.ok) {
    return spec.queryId;
  }
  const answer = judged.result.value;
  return (spec.kind === 'search' || spec.kind === 'exchange') && hasQueryId(answer)
    ? answer.id
    : null;
};

/** The search and exchange answers carry a schema-checked `id` (S1). The account page is text and carries none. */
const hasQueryId = (answer: object | string): answer is { readonly id: QueryId } =>
  typeof answer === 'object' && typeof Reflect.get(answer, 'id') === 'string';

const archive = async <K extends SendKind, A extends object | string>(
  deps: SendDeps,
  spec: SendSpec<K>,
  done: { readonly judged: Judged<A>; readonly ts: number; readonly durationMs: number },
): Promise<SendOutcomeAs<A>> => {
  const built = buildRecord({
    ...(deps.game === undefined ? {} : { game: deps.game }),
    id: deps.rng(),
    ts: done.ts,
    durationMs: done.durationMs,
    kind: spec.kind,
    identity: deps.transport.identity.id,
    priority: spec.priority,
    origin: spec.origin,
    league: spec.league,
    queryId: recordQueryId(spec, done.judged),
    parentId: spec.parentId,
    chunk: spec.chunk,
    request: spec.request,
    requestHeaders:
      spec.request.method === 'POST'
        ? { accept: ACCEPT, 'user-agent': deps.userAgent, 'content-type': ACCEPT }
        : { accept: ACCEPT, 'user-agent': deps.userAgent },
    answer: done.judged.answer,
    outcome: done.judged.outcome,
  });
  const record = withoutSecrets(built, done.judged.sent);
  const appended = await appendTimed(deps.appendRecord, deps.clock.mono, record);
  deps.state.noteAppend({ ok: appended.ok });
  if (!appended.ok) {
    deps.log.warn({
      event: 'trade-archive-append-failed',
      recordId: record.id,
      cause: appended.error.cause,
      detail: appended.error.detail,
    });
  }
  return {
    result: done.judged.result,
    archived: appended.ok ? appended.value : null,
    recordId: record.id,
    retried: false,
  };
};

/** One request: refuse before sending, or send once, observe, classify, archive and return. */
export const sendOne = async <K extends SendKind>(
  deps: SendDeps,
  spec: SendSpec<K>,
): Promise<SendOutcome<K>> => sendAs(deps, spec, (response) => classify(spec.kind, response));

type Attempt<K extends SendKind, A> = {
  readonly spec: SendSpec<K>;
  readonly classifyAnswer: (response: TransportResponse) => ClassifiedAs<A>;
};

/** One granted send: the outcome, and whether home may be asked once more for it (S27 R17). */
const attemptOn = async <K extends SendKind, A extends object | string>(
  client: SendDeps,
  granted: TradeTransport,
  { spec, classifyAnswer }: Attempt<K, A>,
): Promise<{ readonly outcome: SendOutcomeAs<A>; readonly retry: boolean }> => {
  // S27 R17: the send, the observe and the record all name the granted identity, the record its User-Agent.
  const onHome = granted === client.transport;
  const userAgent = onHome ? client.userAgent : (granted.userAgent ?? UNKNOWN_AGENT);
  const deps: SendDeps = { ...client, transport: granted, userAgent };
  // An abort while the grant was handed over: nothing is sent, the grant is observed unanswered (R9).
  if (isAborted(spec.signal)) {
    const aborted = transportFailure('aborted', 'aborted after the grant, nothing sent');
    observeSent(deps, spec, { ok: false, error: aborted });
    return { outcome: unsent(aborted), retry: false };
  }
  const ts = deps.clock.wall.now();
  const startedAt = deps.clock.mono.now();
  const { transport } = deps;
  const timed = { transport, clock: deps.clock.mono, timeoutMs: REQUEST_TIMEOUT_MS };
  const sent = await sendTimed(timed, spec.request, spec.signal);
  const durationMs = deps.clock.mono.now() - startedAt;
  observeSent(deps, spec, sent);
  const retry = !onHome && retriesOnHome(sent);
  // R20: the transport was not ready and sent nothing, so no record and no count.
  if (!sent.ok && sent.error.cause === 'one-sender') {
    if (!retry) {
      spec.onError?.(sent.error);
    }
    return { outcome: unsent(sent.error), retry };
  }
  const judged = judge(classifyAnswer, sent);
  if (!retry && !judged.result.ok) {
    spec.onError?.(judged.result.error);
  }
  deps.state.noteSent(spec.kind);
  // R25: the session verdict is home's cookie's, so another identity's answer only counts.
  const error = judged.result.ok ? null : judged.result.error;
  deps.state.noteOutcome(
    judged.outcome,
    onHome ? tradeErrorClass(error) : null,
    onHome ? judged.answer.status : null,
  );
  return { outcome: await archive(deps, spec, { judged, ts, durationMs }), retry };
};

/** S27 R17: home's own checks and grant, once, after a first attempt on another identity. */
const retriedOn = async <K extends SendKind, A extends object | string>(
  client: SendDeps,
  first: SendOutcomeAs<A>,
  attempt: Attempt<K, A>,
): Promise<SendOutcomeAs<A>> => {
  const { spec } = attempt;
  let second = first;
  if (!isDone(spec)) {
    const home = await preflight(client, spec, client.transport);
    second = home.ok
      ? (await attemptOn(client, home.value, attempt)).outcome
      : unsent<A>(home.error);
  }
  if (second.recordId !== null) {
    return second;
  }
  // Nothing was sent on home: a first attempt that was sent is the answer, so its spend counts and no refusal resends it.
  if (first.recordId !== null) {
    return first;
  }
  // Nothing was sent at all: home's refusal, or a withdrawn request's `aborted` (S3 R16a).
  return isDone(spec) ? unsent(abortedFailure('withdrawn, nothing sent')) : second;
};

/** `sendOne` with the answer classified by `classifyAnswer` (S22 R6: PoE1's leagues list has its own schema). */
export const sendAs = async <K extends SendKind, A extends object | string>(
  client: SendDeps,
  spec: SendSpec<K>,
  classifyAnswer: (response: TransportResponse) => ClassifiedAs<A>,
): Promise<SendOutcomeAs<A>> => {
  const granted = await preflight(client, spec);
  if (!granted.ok) {
    return unsent(granted.error);
  }
  const { outcome, retry } = await attemptOn(client, granted.value, { spec, classifyAnswer });
  return retry
    ? { ...(await retriedOn(client, outcome, { spec, classifyAnswer })), retried: true }
    : outcome;
};

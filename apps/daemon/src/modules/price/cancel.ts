// A paid run's trade calls and its cancelled end: the trade client's facade in the pricing run's shape (an Adapter) whose run
// signal withdraws only waiting acquires, and the `hung_up` row and log line of a run its last caller left.
import { itemHash, type LeagueId, type PriceRun, type Spend } from '@exile-workbench/contracts';
import type { PricingDeps, runPricing } from '@exile-workbench/pricing';
import type { Pricing } from '@exile-workbench/store';
import type { Trade2Client } from '@exile-workbench/trade';
import type { ProgressHooks } from './progress.ts';

/** The reason of a run its last caller left. */
const CLIENT_GONE = 'client-gone';

/** The answer of a caller that left, read by no caller (ask.ts `HUNG_UP`). */
const HUNG_UP = 'hung-up';

export const spentOf = (spend: Spend): boolean => spend.searches + spend.fetches > 0;

type SearchAnswer = Awaited<ReturnType<Trade2Client['search']>>;

/** The trade client's answer to a call aborted before it was sent or in flight. */
const abortedCall = (answer: SearchAnswer): boolean =>
  !answer.ok && answer.error.kind === 'transport' && answer.error.cause === 'aborted';

/** A search's record id under its query id, the parent its fetches name. */
const remember = (parents: Map<string, string | null>, answer: SearchAnswer): void => {
  const queryId = answer.ok ? answer.value.answer.id : undefined;
  if (answer.ok && queryId !== undefined) {
    parents.set(queryId, answer.value.recordId);
  }
};

/**
 * The trade client's facade at priority `click` in the pricing run's shape; a fetch names the search record of its query (`parentId`).
 * The pricing run's run signal withdraws only an acquire still waiting at the bank; a request already granted or in
 * flight is cancelled by the daemon's stop alone, so its spend is paid and observed. `withdrawn` counts the calls the pricing run
 * counted that sent nothing.
 */
export const tradeDeps = (
  trade2: Pick<Trade2Client, 'search' | 'fetch'>,
  run: {
    readonly league: LeagueId;
    readonly stop: AbortSignal;
    readonly origin: string;
    /** The bank's admission hooks of each family, carried on the search and each fetch. */
    readonly hooks?: (family: 'search' | 'fetch') => ProgressHooks;
  },
): { readonly deps: Pick<PricingDeps, 'search' | 'fetch'>; readonly withdrawn: Spend } => {
  const parents = new Map<string, string | null>();
  const call = {
    priority: 'click',
    origin: run.origin,
    league: run.league,
    signal: run.stop,
  } as const;
  const withdrawn = { searches: 0, fetches: 0 };
  const paidQueries = new Set<string>();
  // An `aborted` answer sent nothing when the run's signal aborted before the call (the trade client asks no grant), or when the stop
  // still has not aborted: only the stop cancels a request in flight.
  const unsent = (before: { readonly aborted: boolean }): boolean =>
    before.aborted || !run.stop.aborted;
  return {
    withdrawn,
    deps: {
      search: async (text, signal) => {
        const before = { aborted: signal.aborted };
        const answer = await trade2.search({
          ...call,
          ...run.hooks?.('search'),
          body: text,
          acquireSignal: signal,
        });
        withdrawn.searches += abortedCall(answer) && unsent(before) ? 1 : 0;
        remember(parents, answer);
        return answer;
      },
      fetch: async (queryId, ids, signal) => {
        const before = { aborted: signal.aborted };
        const answer = await trade2.fetch({
          ...call,
          ...run.hooks?.('fetch'),
          queryId,
          ids,
          parentId: parents.get(queryId) ?? null,
          acquireSignal: signal,
        });
        // A sent chunk is a page or an error, so every id unasked with no error is a call that sent nothing.
        const none =
          answer.ok && answer.value.error === null && answer.value.unasked.length === ids.length;
        // The pricing run counts one fetch per command, a resend included: a resend withdrawn after its query paid a
        // chunk is that paid fetch, never a withdrawn one.
        const paidBefore = paidQueries.has(queryId);
        if (answer.ok && !none) {
          paidQueries.add(queryId);
        }
        withdrawn.fetches += none && ids.length > 0 && unsent(before) && !paidBefore ? 1 : 0;
        return answer;
      },
    },
  };
};

type Ran = Awaited<ReturnType<typeof runPricing>>;

/** A cancelled run's outcome with the spend the trade client sent, the pricing run's count less the calls withdrawn unsent. */
export const withoutWithdrawn = (ran: Ran, withdrawn: Spend): Ran => {
  const counted = ran.ok ? ran.value.spend : ran.error.spend;
  const spend = {
    searches: Math.max(0, counted.searches - withdrawn.searches),
    fetches: Math.max(0, counted.fetches - withdrawn.fetches),
  };
  return ran.ok
    ? { ok: true, value: { ...ran.value, spend } }
    : { ok: false, error: { ...ran.error, spend } };
};

/** The pricing run's `rng`, keeping the run id it draws first: a cancelled run the pricing run refused still names its run. */
export const drawOnce = (
  rng: () => string,
): { readonly rng: () => string; readonly id: () => string | null } => {
  const drawn: { id: string | null } = { id: null };
  return {
    rng: () => {
      const id = rng();
      drawn.id ??= id;
      return id;
    },
    id: () => drawn.id,
  };
};

/** What the `hung_up` row of a cancelled run names of its ask. */
export type GoneAsk = {
  readonly league: LeagueId;
  readonly origin: string;
  readonly itemText: string;
  readonly rung0Hash: string;
  readonly category: string | null;
};

export type GoneDeps = {
  readonly recordAsk: Pricing['recordAsk'];
  readonly nowMs: () => number;
  readonly info: (fields: object, msg: string) => void;
};

/** The store's `hung_up` for a caller gone before its run started: it spent nothing. */
export const recordHungUp = async (
  deps: Pick<GoneDeps, 'recordAsk' | 'nowMs'>,
  ask: Omit<GoneAsk, 'category'>,
): Promise<void> => {
  await deps.recordAsk({
    kind: 'hung_up',
    ts: deps.nowMs(),
    runId: null,
    replayOf: null,
    league: ask.league,
    origin: ask.origin,
    itemHash: itemHash(ask.itemText),
    itemText: ask.itemText,
    rung0Hash: ask.rung0Hash,
    category: null,
    status: null,
    answer: null,
    answerV: null,
    refusal: null,
    searches: 0,
    fetches: 0,
    rulesV: null,
    ownKey: null,
  });
};

/**
 * A run its last caller left is written `hung_up` with its sent spend and its partial run or steps,
 * never as a `run` a later ask could replay, and logged once.
 */
export const recordGone = async (
  deps: GoneDeps,
  ask: GoneAsk,
  gone: { readonly ran: Ran; readonly runId: string | null },
): Promise<void> => {
  const { ran, runId } = gone;
  const spend = ran.ok ? ran.value.spend : ran.error.spend;
  deps.info(
    { runId, league: ask.league, rung0Hash: ask.rung0Hash, reason: CLIENT_GONE, spend },
    'price.run-cancelled',
  );
  const kept: PriceRun | { readonly steps: PriceRun['steps'] } = ran.ok
    ? ran.value
    : { steps: ran.error.steps };
  await deps.recordAsk({
    kind: 'hung_up',
    ts: deps.nowMs(),
    runId,
    replayOf: null,
    league: ask.league,
    origin: ask.origin,
    itemHash: itemHash(ask.itemText),
    itemText: ask.itemText,
    rung0Hash: ask.rung0Hash,
    category: ask.category,
    status: null,
    answer: spentOf(spend) ? JSON.stringify(kept) : null,
    answerV: null,
    refusal: CLIENT_GONE,
    searches: spend.searches,
    fetches: spend.fetches,
    rulesV: null,
    ownKey: null,
  });
};

/** A run whose last caller left while it waited for rates: `hung_up`, nothing spent, logged. */
export const recordGoneWaiting = async (deps: GoneDeps, ask: GoneAsk): Promise<typeof HUNG_UP> => {
  const spend = { searches: 0, fetches: 0 };
  const ran: Ran = {
    ok: false,
    error: { kind: 'stopping', error: CLIENT_GONE, retryAfterMs: null, spend, steps: [] },
  };
  await recordGone(deps, ask, { ran, runId: null });
  return HUNG_UP;
};

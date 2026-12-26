// @layer unit. S4 R40, R45: every row of the deps-answer mapping, search and fetch.
import {
  ListingIdSchema,
  QueryIdSchema,
  type ListingId,
  type TradeError,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type {
  Answer,
  CallError,
  Refused,
  Trade2FetchOutcome,
  Trade2SearchResult,
  TransportFailure,
} from '../types.ts';
import { classify, type Outcome } from './classify.ts';

const QUERY = QueryIdSchema.parse('q1');
const IDS: readonly ListingId[] = ['a1', 'a2'].map((id) => ListingIdSchema.parse(id));
const SEARCH_GATE_MS = 1500;
const FETCH_GATE_MS = 2500;

const gateMs = (family: 'search' | 'fetch'): number =>
  family === 'search' ? SEARCH_GATE_MS : FETCH_GATE_MS;

const tradeError = (status: number, errorClass: TradeError['class']): TradeError => ({
  kind: 'trade-error',
  status,
  code: null,
  message: `status ${String(status)}`,
  class: errorClass,
});

const refused = (reason: Refused['reason'], retryAfterMs: number | null = null): Refused => ({
  kind: 'refused',
  reason,
  retryAfterMs,
  detail: reason,
});

const transport = (
  cause: TransportFailure['cause'],
  retryAfterMs: number | null = null,
): TransportFailure => ({ kind: 'transport', cause, status: null, detail: cause, retryAfterMs });

const searchResultOf = (): Trade2SearchResult => ({
  answer: { id: QUERY, result: IDS, total: 2 },
  body: '{}',
  archived: null,
  recordId: null,
});

const fetchOutcome = (
  state: 'complete' | 'partial',
  error: CallError | null,
): Trade2FetchOutcome => {
  const complete = state === 'complete';
  return {
    listings: complete ? IDS.map((id) => ({ id, listing: {}, item: {} })) : [],
    missing: [],
    unasked: complete ? [] : IDS,
    complete,
    error,
    warnings: [],
    archived: [],
  };
};

const errOf = (error: CallError): Answer => ({ ok: false, error });

describe('classify', () => {
  it('reads an Ok search and a complete Ok fetch as ok with their values', () => {
    const searchResult = searchResultOf();
    expect(classify({ ok: true, value: searchResult }, 'search', gateMs)).toEqual({
      kind: 'ok',
      value: searchResult,
    });
    const complete = fetchOutcome('complete', null);
    expect(classify({ ok: true, value: complete }, 'fetch', gateMs)).toEqual({
      kind: 'ok',
      value: complete,
    });
  });

  // R40 bullet 1 and R45: a search or fetch Err(TradeError).
  it.each<{
    readonly name: string;
    readonly error: TradeError;
    readonly family: 'search' | 'fetch';
    readonly want: Outcome;
  }>([
    {
      name: 'a 429 search',
      error: tradeError(429, 'rate-limited'),
      family: 'search',
      want: { kind: 'rate-limited', retryAfterMs: SEARCH_GATE_MS, partial: null },
    },
    {
      name: 'a 429 fetch',
      error: tradeError(429, 'rate-limited'),
      family: 'fetch',
      want: { kind: 'rate-limited', retryAfterMs: FETCH_GATE_MS, partial: null },
    },
    {
      name: 'a 429 of class other',
      error: tradeError(429, 'other'),
      family: 'search',
      want: { kind: 'rate-limited', retryAfterMs: SEARCH_GATE_MS, partial: null },
    },
    {
      name: 'class rate-limited, not 429',
      error: tradeError(400, 'rate-limited'),
      family: 'fetch',
      want: { kind: 'rate-limited', retryAfterMs: FETCH_GATE_MS, partial: null },
    },
    {
      name: 'class session',
      error: tradeError(401, 'session'),
      family: 'search',
      want: { kind: 'session-refused', error: tradeError(401, 'session') },
    },
    {
      name: 'class query',
      error: tradeError(400, 'query'),
      family: 'search',
      want: { kind: 'trade-error', error: tradeError(400, 'query') },
    },
    {
      name: 'class other',
      error: tradeError(502, 'other'),
      family: 'fetch',
      want: { kind: 'trade-error', error: tradeError(502, 'other') },
    },
  ])('reads a TradeError, $name', ({ error, family, want }) => {
    expect(classify(errOf(error), family, gateMs)).toEqual(want);
  });

  it('never answers a 429 retry under 1000 ms, whatever gateMs says', () => {
    const outcome = classify(errOf(tradeError(429, 'rate-limited')), 'search', () => 200);
    expect(outcome).toEqual({ kind: 'rate-limited', retryAfterMs: 1000, partial: null });
  });

  // R40 bullet 2: Refused reasons.
  it.each<[Refused['reason'], Outcome['kind']]>([
    ['budget', 'wait'],
    ['stopped', 'stopping'],
    ['no-session', 'session-refused'],
    ['not-securable', 'upstream'],
    ['invalid-input', 'upstream'],
    ['archive-down', 'upstream'],
  ])('reads Refused{%s} as %s', (reason, kind) => {
    const error = refused(reason, 30_000);
    const outcome = classify(errOf(error), 'search', gateMs);
    if (kind === 'wait') {
      expect(outcome).toEqual({ kind, cause: 'budget', retryAfterMs: 30_000, partial: null });
    } else {
      expect(outcome).toEqual({ kind, error });
    }
  });

  // R40 bullet 2: TransportFailure causes.
  it.each<[TransportFailure['cause'], Outcome['kind']]>([
    ['one-sender', 'wait'],
    ['aborted', 'stopping'],
    ['network', 'upstream'],
    ['timeout', 'upstream'],
    ['too-large', 'upstream'],
    ['challenge', 'upstream'],
    ['http', 'upstream'],
    ['shape', 'upstream'],
  ])('reads TransportFailure{%s} as %s', (cause, kind) => {
    const error = transport(cause, 5000);
    const outcome = classify(errOf(error), 'fetch', gateMs);
    if (kind === 'wait') {
      expect(outcome).toEqual({ kind, cause: 'one-sender', retryAfterMs: 5000, partial: null });
    } else {
      expect(outcome).toEqual({ kind, error });
    }
  });

  // R40 bullet 3, R44a, R45: a fetch Ok{complete:false}.
  it('reads a partial fetch with a budget refusal as a wait carrying the partial page', () => {
    const partial = fetchOutcome('partial', refused('budget', 30_000));
    expect(classify({ ok: true, value: partial }, 'fetch', gateMs)).toEqual({
      kind: 'wait',
      cause: 'budget',
      retryAfterMs: 30_000,
      partial,
    });
  });

  it('reads a partial fetch with a one-sender failure as a wait carrying the partial page', () => {
    const partial = fetchOutcome('partial', transport('one-sender', 5000));
    expect(classify({ ok: true, value: partial }, 'fetch', gateMs)).toEqual({
      kind: 'wait',
      cause: 'one-sender',
      retryAfterMs: 5000,
      partial,
    });
  });

  it('reads a partial fetch with a 429 as rate-limited at the fetch gate, the page carried', () => {
    const partial = fetchOutcome('partial', tradeError(429, 'rate-limited'));
    expect(classify({ ok: true, value: partial }, 'fetch', gateMs)).toEqual({
      kind: 'rate-limited',
      retryAfterMs: FETCH_GATE_MS,
      partial,
    });
  });

  it.each<[string, CallError]>([
    ['Refused stopped', refused('stopped')],
    ['an aborted transport', transport('aborted')],
  ])('reads a partial fetch with %s as stopping (R40, R46)', (_name, error) => {
    const partial = fetchOutcome('partial', error);
    expect(classify({ ok: true, value: partial }, 'fetch', gateMs)).toEqual({
      kind: 'stopping',
      error,
    });
  });

  it('reads a partial fetch whose login ended as session-refused, so the user is told of the login (R40)', () => {
    const error = tradeError(401, 'session');
    expect(classify({ ok: true, value: fetchOutcome('partial', error) }, 'fetch', gateMs)).toEqual({
      kind: 'session-refused',
      error,
    });
  });

  it.each<[string, CallError | null]>([
    ['no error', null],
    ['a 502 TradeError', tradeError(502, 'other')],
    ['a network failure', transport('network')],
    ['another Refused', refused('archive-down')],
  ])('reads a partial fetch with %s as a failed fetch carrying the page', (_name, error) => {
    const partial = fetchOutcome('partial', error);
    expect(classify({ ok: true, value: partial }, 'fetch', gateMs)).toEqual({
      kind: 'failed-fetch',
      outcome: partial,
    });
  });
});

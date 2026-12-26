// @layer unit. The tick outcome (S12a R3, AC11): which first-page failures yield, which fail, and changed by stock hash.
import type { ClientError } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import { firstPageOutcome, pollOutcome } from './outcome.ts';

const refused = (
  reason: Extract<ClientError, { kind: 'refused' }>['reason'],
  detail: string,
): ClientError => ({
  kind: 'refused',
  reason,
  retryAfterMs: null,
  detail,
});

const transport = (cause: Extract<ClientError, { kind: 'transport' }>['cause']): ClientError => ({
  kind: 'transport',
  cause,
  status: null,
  detail: cause,
  retryAfterMs: null,
});

const tradeError = (cls: 'session' | 'rate-limited' | 'query' | 'other'): ClientError => ({
  kind: 'trade-error',
  status: cls === 'session' ? 401 : 429,
  code: null,
  message: cls,
  class: cls,
});

describe('tick outcome', () => {
  it('a first page refused budget background-ceiling, a one-sender transport failure or archive-down yields with no write, rate-limited yields, a session TradeError fails, and a written poll is changed when its stock hash differs from the newest earlier poll or none exists, else unchanged', () => {
    expect(firstPageOutcome(refused('budget', 'background-ceiling'))).toBe('yielded');
    expect(firstPageOutcome(refused('budget', 'one-sender'))).toBe('yielded');
    expect(firstPageOutcome(refused('archive-down', 'the trade archive is not writable'))).toBe(
      'yielded',
    );
    expect(firstPageOutcome(refused('stopped', 'the daemon is stopping'))).toBe('yielded');
    expect(firstPageOutcome(transport('one-sender'))).toBe('yielded');
    expect(firstPageOutcome(tradeError('rate-limited'))).toBe('yielded');

    expect(firstPageOutcome(tradeError('session'))).toBe('failed');
    expect(firstPageOutcome(tradeError('query'))).toBe('failed');
    expect(firstPageOutcome(transport('network'))).toBe('failed');
    expect(firstPageOutcome(refused('invalid-input', 'account: 0 characters, not 1 to 64'))).toBe(
      'failed',
    );
    expect(firstPageOutcome(refused('no-session', 'no cookie'))).toBe('failed');

    expect(pollOutcome('a'.repeat(64), null)).toBe('changed');
    expect(pollOutcome('a'.repeat(64), 'b'.repeat(64))).toBe('changed');
    expect(pollOutcome('a'.repeat(64), 'a'.repeat(64))).toBe('unchanged');
  });
});

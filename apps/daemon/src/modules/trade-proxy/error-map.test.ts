// @layer unit. S6 R24's table: each client error's status, code, message and Retry-After.
import { bankRefusalReason } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import {
  NOT_SECURABLE_MESSAGE,
  ONE_SENDER_MESSAGE,
  errorAnswer,
  otherLeague,
} from './error-map.ts';

const refused = (
  reason: 'budget' | 'stopped' | 'not-securable' | 'invalid-input' | 'no-session' | 'archive-down',
  retryAfterMs: number | null = null,
) => ({ kind: 'refused', reason, retryAfterMs, detail: `${reason} detail` }) as const;

describe('trade-proxy error map', () => {
  it('maps every row of R24 and rounds Retry-After up to whole seconds', () => {
    expect(
      errorAnswer({ kind: 'trade-error', status: 400, code: 2, message: 'bad', class: 'query' }),
    ).toEqual({ status: 400, headers: {}, body: { error: { code: 2, message: 'bad' } } });
    expect(errorAnswer(refused('budget', 2001))).toEqual({
      status: 429,
      headers: { 'retry-after': '3' },
      body: { error: { code: 3, message: 'budget detail' } },
    });
    expect(errorAnswer(refused('budget', null)).headers).toEqual({});
    expect(errorAnswer(refused('not-securable')).body.error).toEqual({
      code: 2,
      message: NOT_SECURABLE_MESSAGE,
    });
    expect(errorAnswer(refused('invalid-input')).status).toBe(400);
    expect(errorAnswer(refused('no-session'))).toMatchObject({
      status: 401,
      body: { error: { code: 6 } },
    });
    expect(errorAnswer(refused('stopped')).body.error.message).toBe('service stopping');
    const transport = (cause: 'one-sender' | 'timeout') =>
      errorAnswer({ kind: 'transport', cause, status: null, detail: 'x', retryAfterMs: 5000 });
    expect(transport('one-sender')).toEqual({
      status: 503,
      headers: {},
      body: { error: { code: 1, message: ONE_SENDER_MESSAGE } },
    });
    expect(transport('timeout')).toEqual({
      status: 502,
      headers: {},
      body: { error: { code: 1, message: 'timeout' } },
    });
    expect(otherLeague('Dawn').body.error.message).toBe('this overlay prices Dawn only');
  });

  it('W3: a credential the bank refused (S2 R35) answers the no-session 401 code 6 with no Retry-After, never a 429 budget', () => {
    const closed = {
      kind: 'refused',
      reason: bankRefusalReason('identity-refused'),
      retryAfterMs: 3_600_000,
      detail: 'identity-refused',
    } as const;
    expect(errorAnswer(closed)).toEqual({
      status: 401,
      headers: {},
      body: { error: { code: 6, message: 'trade session refused' } },
    });
    expect(bankRefusalReason('invalid-answers')).toBe('budget');
  });
});

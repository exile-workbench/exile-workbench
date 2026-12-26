// @layer unit. S29: the short text of a client error holds no GGG message or path, and which errors yield.
import type { ClientError } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import { clientErrorText, clientErrorYields } from './client-error.ts';

const SECRET = 'Seller1#0001';

const tradeError = (
  status: number,
  errorClass: Extract<ClientError, { kind: 'trade-error' }>['class'],
): ClientError => ({ kind: 'trade-error', status, code: null, message: SECRET, class: errorClass });

const refused = (reason: Extract<ClientError, { kind: 'refused' }>['reason']): ClientError => ({
  kind: 'refused',
  reason,
  retryAfterMs: null,
  detail: SECRET,
});

const transport = (cause: Extract<ClientError, { kind: 'transport' }>['cause']): ClientError => ({
  kind: 'transport',
  cause,
  status: null,
  detail: SECRET,
  retryAfterMs: null,
});

describe('client error of a tick', () => {
  it('the text names kind, status, class or cause and never the detail or message', () => {
    expect(
      [tradeError(429, 'rate-limited'), refused('budget'), transport('shape')].map(clientErrorText),
    ).toEqual(['trade-error 429 rate-limited', 'refused budget', 'transport shape']);
  });

  it('a bank refusal, a rate limit and one-sender yield, any other fails', () => {
    const yielding = [
      refused('budget'),
      refused('stopped'),
      refused('archive-down'),
      tradeError(429, 'rate-limited'),
      transport('one-sender'),
    ];
    const failing = [
      refused('no-session'),
      refused('invalid-input'),
      tradeError(403, 'session'),
      transport('shape'),
      transport('network'),
    ];
    expect(yielding.map(clientErrorYields)).toEqual(yielding.map(() => true));
    expect(failing.map(clientErrorYields)).toEqual(failing.map(() => false));
  });
});

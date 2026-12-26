// @layer unit. S34 data, R8: one archive line per door call, `v: 1`, in its game's `agent/<door>` stream.
import { describe, expect, it } from 'vitest';
import { agentLine } from './archive-line.ts';

describe('agentLine', () => {
  it('a refusal and an answer each make one v1 line for the stream of their door and game', () => {
    const refused = agentLine({
      door: 'search',
      game: 'poe2',
      request: { purpose: 'test' },
      status: 429,
      answer: { ok: false, error: 'budget', retryAfterSec: 2 },
      spend: null,
      ts: 1_800_000_000_000,
      ms: 12,
    });
    expect(refused).toEqual({
      game: 'poe2',
      stream: 'agent/search',
      line: {
        v: 1,
        ts: 1_800_000_000_000,
        door: 'search',
        status: 429,
        request: { purpose: 'test' },
        answer: { ok: false, error: 'budget', retryAfterSec: 2 },
        spend: null,
        ms: 12,
      },
    });
    expect(
      agentLine({
        door: 'item-filters',
        game: 'poe1',
        request: {},
        status: 200,
        answer: { ok: true },
        spend: { searches: 0, fetches: 0 },
        ts: 1,
        ms: 0,
      }).stream,
    ).toBe('agent/item-filters');
  });
});

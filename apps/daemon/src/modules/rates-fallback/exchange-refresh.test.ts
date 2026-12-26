// @layer unit. S37 R7-R9, AC6: two background bulk-exchange reads, exalted per divine then chaos per exalted, a securable
// body each; a failed read holds the failure and sends no second read.
import { Trade2ExchangeAnswerSchema, LeagueIdSchema } from '@exile-workbench/contracts';
import type { Trade2Client } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import { exchangeBody, refreshExchange } from './exchange-refresh.ts';

const LEAGUE = LeagueIdSchema.parse('Fate of the Vaal');

/** An answer of 6 offers, each `pay` of `have` for one `want`. */
const answerOf = (have: string, want: string, pay: number) =>
  Trade2ExchangeAnswerSchema.parse({
    id: 'Q1',
    result: Object.fromEntries(
      [0, 1, 2, 3, 4, 5].map((i) => [
        `e${String(i)}`,
        {
          id: `e${String(i)}`,
          item: null,
          listing: {
            offers: [
              {
                exchange: { currency: have, amount: pay },
                item: { currency: want, amount: 1, stock: 20, id: `i${String(i)}` },
              },
            ],
          },
        },
      ]),
    ),
  });

type Client = Pick<Trade2Client, 'exchange'>;
type ExchangeInput = Parameters<Trade2Client['exchange']>[0];

const clientOf = (inputs: ExchangeInput[], o: { readonly failSecond: boolean }): Client => ({
  exchange: async (input) => {
    inputs.push(input);
    if (o.failSecond && inputs.length === 2) {
      return Promise.resolve({
        ok: false,
        error: { kind: 'refused', reason: 'budget', retryAfterMs: 1000, detail: 'gated' },
        archived: null,
      });
    }
    const first = inputs.length === 1;
    const answer = first ? answerOf('exalted', 'divine', 40) : answerOf('chaos', 'exalted', 0.25);
    return Promise.resolve({
      ok: true,
      value: { answer, archived: null, recordId: null },
      archived: null,
    });
  },
});

const live = (): AbortSignal => new AbortController().signal;

describe('the live exchange refresh (S37 R7-R9)', () => {
  it('reads exalted per divine, then chaos per exalted, at background priority with securable bodies', async () => {
    const inputs: ExchangeInput[] = [];
    const held = await refreshExchange(clientOf(inputs, { failSecond: false }), {
      league: LEAGUE,
      wallMs: () => 5,
      priority: 'background',
      signal: live(),
    });
    expect(inputs.map((i) => [i.league, i.priority, i.body])).toEqual([
      [LEAGUE, 'background', exchangeBody('exalted', 'divine')],
      [LEAGUE, 'background', exchangeBody('chaos', 'exalted')],
    ]);
    expect(exchangeBody('exalted', 'divine')).toBe(
      '{"query":{"status":{"option":"securable"},"have":["exalted"],"want":["divine"]},"sort":{"have":"asc"},"engine":"new"}',
    );

    expect(held).toMatchObject({
      kind: 'read',
      league: LEAGUE,
      downloadedMs: 5,
      exaltedPerDivine: { rate: 40, kept: 6 },
      chaosPerExalted: { rate: 0.25, kept: 6 },
    });
  });

  it('holds the failure of the second read', async () => {
    const inputs: ExchangeInput[] = [];
    const held = await refreshExchange(clientOf(inputs, { failSecond: true }), {
      league: LEAGUE,
      wallMs: () => 5,
      priority: 'background',
      signal: live(),
    });
    expect(held).toEqual({ kind: 'failed', league: LEAGUE, cause: 'budget' });
  });
});

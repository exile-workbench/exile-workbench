// @layer module. S16 R45, AC47 (amendment of 09.12.2026): with the league watch holding a list that lacks the configured
// league, POST /price is refused before any search with a text naming the league; an unknown list runs as before.
import { LeagueIdSchema, type LeagueWatch } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { basePeers, storeWith, testModuleContext } from '../../module-context.testing.ts';
import { countingTrade2, health, memoryStore } from './ask-testing.ts';
import { priceModule } from './index.ts';

const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');
const NOW_MS = 1_800_000_000_000;
const unused = (): never => {
  throw new Error('not used');
};
const BODY = JSON.stringify({ game: 'poe2', itemText: 'Item Class: Belts', unit: 'exalted' });

const watchOf = (listed: boolean | null): LeagueWatch => ({
  configured: LEAGUE,
  list: listed === null ? 'unknown' : 'known',
  listed,
  offered: null,
  dismissed: false,
  readAtMs: listed === null ? null : 1,
  unknownSinceMs: listed === null ? 1 : null,
  error: null,
});

const ask = async (listed: boolean | null) => {
  const trade2 = countingTrade2();
  const { pricing } = memoryStore({ readFails: false, nowMs: NOW_MS });
  const ctx = testModuleContext('price', {
    // Not loaded on purpose: a check that passes the league seam stops at the game data, still before any search.
    gameData: { ok: false, error: 'game data not loaded (test)' },
    poe2League: () => LEAGUE,
    status: { fail: () => undefined, off: () => undefined },
    store: {
      ...storeWith({
        append: unused,
        appendAnswer: unused,
        appendLine: unused,
        writable: unused,
        read: unused,
      }),
      pricing: { ...pricing, checksByIds: unused, recordMarketWatchRun: unused },
      health: health({ writable: true, nowMs: NOW_MS }),
    },
    peers: {
      ...basePeers(),
      trade2: trade2.client,
      leagues: () => ({ poe1: watchOf(null), poe2: watchOf(listed) }),
    },
  });
  await priceModule.start(ctx, {});
  const res = await ctx.routes.inject({
    method: 'POST',
    url: '/price',
    headers: { 'content-type': 'application/json' },
    payload: BODY,
  });
  await ctx.routes.close();
  return { body: res.json<unknown>(), trade2 };
};

describe('a price check in a league the trade site no longer lists', () => {
  it('is refused no-league naming the league, before any search', async () => {
    const { body, trade2 } = await ask(false);

    expect(body).toMatchObject({
      ok: false,
      reason: 'no-league',
      error:
        'the trade site no longer lists the PoE2 league Forbidden Rites: switch the league in the notice or in Configure',
    });
    expect(trade2.grants()).toBe(0);
  });

  it('with the list unknown or the league listed, the check runs on as before (here to the game data refusal)', async () => {
    for (const listed of [null, true]) {
      const { body } = await ask(listed);
      expect(body).toMatchObject({ ok: false, reason: 'no-game-data' });
    }
  });
});

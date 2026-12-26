// @layer unit. S28 R4, AC5: the PoE1 run parts over a context's game data, stored pass and clock.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import type { Poe1RequestBuilder, Poe1TierTable } from '@exile-workbench/pricing';
import { describe, expect, it } from 'vitest';
import type { StoredDense } from './define-module.ts';
import { basePeers, testModuleContext } from './module-context.testing.ts';
import { poe1PassOf } from './poe1-pass.testing.ts';
import { poe1RunParts } from './poe1-run-parts.ts';

const LEAGUE = LeagueIdSchema.parse('Mercenaries');
const NOW_MS = 1_800_000_000_000;

const TABLE: Poe1TierTable = { entries: new Map(), bases: new Map() } as const;
const REQUEST: Poe1RequestBuilder = () => ({
  ok: false,
  error: { kind: 'not-ported', error: 'the PoE1 builder itself' },
});

const gameData: GameData = {
  buildInput: () => ({ ok: false, error: { reason: 'not-ported', error: 'unused' } }),
  buildListingInput: () => ({ ok: false, error: { reason: 'not-ported', error: 'unused' } }),
  tradeTagToRefName: () => new Map(),
  // PoE2's table slot: a PoE1 run never reads it.
  tierTable: () => null,
  pseudoTables: () => null,
  poe1: { tierTable: () => TABLE, request: REQUEST },
} as const;

const partsOf = (o: {
  readonly gameData:
    | { readonly ok: true; readonly value: GameData }
    | { readonly ok: false; readonly error: string };
  readonly pass: StoredDense | null;
}) => {
  const asked: string[] = [];
  const parts = poe1RunParts(
    testModuleContext('parts', {
      gameDataOf: (game) => {
        asked.push(game);
        return o.gameData;
      },
      peers: {
        ...basePeers(),
        ninjaPoe1: {
          latest: (league) => (league === LEAGUE ? o.pass : null),
          priors: () => [],
          asked: (league) => (league === LEAGUE ? o.pass : null),
          passAgeMs: () => null,
        },
      },
    }),
  );
  return { parts, asked };
};

describe('PoE1 run parts', () => {
  it('gameDataOf poe1 Ok and a stored pass answer the tier table, the request builder and the market, an Err game data answers its init error, and no pass answers no-rates', () => {
    const pass = poe1PassOf(LEAGUE, NOW_MS);
    const whole = partsOf({ gameData: { ok: true, value: gameData }, pass });
    expect(whole.asked).toEqual(['poe1']);
    expect(whole.parts.tierTable()).toBe(TABLE);
    expect(whole.parts.request).toBe(REQUEST);
    const market = whole.parts.market(LEAGUE, 'ladder');
    expect(market.ok && market.value.rates).toBe(pass.pass.rates);

    const down = partsOf({ gameData: { ok: false, error: 'APT core failed' }, pass });
    expect(down.parts.tierTable()).toBeNull();
    // Nothing of the input is read: the builder has no data to build from.
    const built: unknown = Reflect.apply(down.parts.request, undefined, []);
    expect(built).toEqual({ ok: false, error: { kind: 'not-ported', error: 'APT core failed' } });

    const unpriced = partsOf({ gameData: { ok: true, value: gameData }, pass: null });
    expect(unpriced.parts.market(LEAGUE, 'ladder')).toMatchObject({
      ok: false,
      error: { reason: 'no-rates' },
    });
  });
});

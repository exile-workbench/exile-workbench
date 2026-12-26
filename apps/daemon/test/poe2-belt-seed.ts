// Test-only seeding of a PoE2 cached run (S25 AC4, S23 W6): the rare belt's rung 0 as the route builds it, and S5 R14's
// fresh `run` row of the recorded ring run under that rung 0, so a PoE2 POST /price of the belt answers cached.
import { fileURLToPath } from 'node:url';
import {
  itemHash,
  parseJson,
  PRICE_RUN_VERSION,
  PriceRunSchema,
  type LeagueId,
} from '@exile-workbench/contracts';
import { readFixture } from '@exile-workbench/config/testing';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { PRICING_RULES_VERSION } from '@exile-workbench/pricing';
import type { Pricing } from '@exile-workbench/store';
import { createClock } from '../src/adapters/clock.ts';
import { openGameData } from '../src/start/game-data.ts';

const gameDataDir = (): string =>
  fileURLToPath(new URL('../../../packages/game-data/', import.meta.url));

/** The PoE2 rare belt's item text. */
export const beltText = (): string =>
  readFixture('packages/game-data/test/fixtures/poe2/tfx/belt-rare.txt');
// The daemon's own price.trade default (modules/price/index.ts), so the test's rung 0 is the route's.
const TRADE_DEFAULT = { collapse: 'app', currency: null, listed: null } as const;

export type BeltRung0 = { readonly rung0Hash: string; readonly category: string | null };

/** The rare belt's rung 0, as the route builds it for `league` (S6 R22). */
export const beltRung0 = async (league: LeagueId): Promise<BeltRung0> => {
  const bundleUrl = await ensureEe2CoreBundle();
  const gameData = await openGameData({ dir: gameDataDir(), bundleUrl }, () => undefined);
  if (!gameData.ok) {
    throw new Error(gameData.error);
  }
  const built = gameData.value.buildInput({
    itemText: beltText(),
    unidUnique: null,
    league,
    trade: TRADE_DEFAULT,
  });
  if (!built.ok || built.value.kind !== 'input') {
    throw new Error('the rare belt builds no input');
  }
  return { rung0Hash: built.value.rung0Hash, category: built.value.input.item.category };
};

/** S5 R14's cache row of a paid belt run, on the daemon's wall clock: the route's cachedAnswer hits it for `league`. */
export const seedBeltRun = async (
  recordAsk: Pricing['recordAsk'],
  // The route's own-accounts key of an empty list (price/index.ts ownAccountsKey), passed by the test that imports it.
  o: { readonly rung0: BeltRung0; readonly league: LeagueId; readonly ownKey: string },
): Promise<void> => {
  const run = parseJson(
    readFixture('packages/contracts/fixtures/price/run-ring.json'),
    PriceRunSchema,
    'PriceRun',
  );
  if (!run.ok) {
    throw new Error('the seed run does not parse');
  }
  const recorded = await recordAsk({
    kind: 'run',
    ts: createClock().nowMs(),
    runId: run.value.runId,
    replayOf: null,
    league: o.league,
    origin: 'panel',
    itemHash: itemHash(beltText()),
    itemText: beltText(),
    rung0Hash: o.rung0.rung0Hash,
    category: o.rung0.category,
    status: run.value.status,
    answer: JSON.stringify(run.value),
    answerV: PRICE_RUN_VERSION,
    refusal: null,
    searches: run.value.spend.searches,
    fetches: run.value.spend.fetches,
    rulesV: PRICING_RULES_VERSION,
    ownKey: o.ownKey,
  });
  if (!recorded.ok) {
    throw new Error(`the seed row was not written: ${JSON.stringify(recorded.error)}`);
  }
};

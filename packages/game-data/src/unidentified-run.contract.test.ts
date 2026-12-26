// @layer module. S19 AC6: row 1402's unidentified input, built over the generated bundle, searches the unidentified copies and its run carries S4 R7's identified state and unid warning.
// eslint-disable-next-line no-restricted-imports -- the test serves the generated data folder beside the bundle, which is no fixture (S19 R5)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, PriceRunSchema } from '@exile-workbench/contracts';
import {
  assembleRun,
  buildQuery,
  newRunState,
  type PricingInput,
  type RateTable,
} from '@exile-workbench/pricing';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureEe2CoreBundle } from '../build/ensure-bundle.ts';
import { traceInput, type BuildDeps, type BuildRequest } from './build-input.ts';
import { loadBuildDeps } from './create-game-data.ts';

const ROW_1402 = 'packages/game-data/test/fixtures/poe2/refusals/1402.txt';

/** S4 R7's unid line, written out (`packages/pricing/src/run/warnings.ts:9`). */
const UNID_WARNING =
  'compared with unidentified copies only: the identified item trades at a different price';

const RUN_ID = '0123456789abcdef0123456789abcdef';

const readerOf =
  (bundleUrl: URL) =>
  (relPath: string): Uint8Array | null =>
    new Uint8Array(readFileSync(fileURLToPath(new URL(relPath, bundleUrl))));

const requestOf = (itemText: string): BuildRequest => ({
  itemText,
  unidUnique: null,
  league: LeagueIdSchema.parse('Standard'),
  trade: { collapse: 'api', currency: null, listed: null },
});

/** The two rates assembleRun reads; preflight refuses a run without them. */
const ratesOf = (): RateTable => {
  const rates = new Map<string, number>([
    ['divine', 100],
    ['exalted', 0.5],
  ]);
  return {
    rateOf: (currency) => rates.get(currency) ?? null,
    from: { source: 'held', downloadedMs: 0, bodySha256: '0'.repeat(64) },
  };
};

/** A no-market answer: no page, no price, no warning of its own. */
const noMarket = (): Parameters<typeof assembleRun>[0] => ({
  status: 'no-market',
  price: null,
  basis: null,
  band: null,
  info: null,
  floor: null,
  strictAnchor: null,
  summary: null,
  droppedMine: 0,
  queryId: null,
  warnings: [],
  queryBody: null,
  modVector: [],
  droppedMods: [],
  loweredMins: false,
  totalMatching: 0,
});

describe('unidentified run', () => {
  let deps: BuildDeps | null = null;
  const input1402 = (): PricingInput => {
    if (deps === null) {
      throw new Error('no build deps');
    }
    const { outcome } = traceInput(deps, requestOf(readFixture(ROW_1402)));
    if (!outcome.ok || outcome.value.kind !== 'input') {
      throw new Error(`1402: no input: ${JSON.stringify(outcome)}`);
    }
    return outcome.value.input;
  };

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    deps = await loadBuildDeps({ readBytes: readerOf(bundleUrl), bundleUrl, log: () => undefined });
  }, 120_000);

  it('row 1402\'s input builds a body whose misc_filters.filters.identified.option is "false" and its assembled run carries identified false, unidentified true and the S4 R7 unid warning', () => {
    const input = input1402();
    const query = buildQuery(input, input.stats);
    if (!query.ok) {
      throw new Error(`1402: no body: ${JSON.stringify(query.error)}`);
    }
    expect(query.value.body.query.filters).toMatchObject({
      misc_filters: { filters: { identified: { option: 'false' } } },
    });

    const run = assembleRun(noMarket(), {
      state: newRunState(input, { tierTable: null }),
      input,
      ctx: { rates: ratesOf(), held: null },
      runId: RUN_ID,
    });
    expect(run.identified).toBe(false);
    expect(run.unidentified).toBe(true);
    expect(run.warnings).toContain(UNID_WARNING);
    expect(PriceRunSchema.safeParse(run).success).toBe(true);
  });

  // EE2 writes `unidentifiedTier` instead of `unidentified` for a copy with `Unidentified (Tier N)` (create-item-filters.ts:443-454).
  const tiered = (text: string, tier: number): string =>
    text.replace(/^Unidentified(?=\r?$)/m, `Unidentified (Tier ${String(tier)})`);
  const RING =
    'Item Class: Rings\nRarity: Rare\nGold Ring\n--------\nItem Level: 60\n--------\nUnidentified\n';
  const WAYSTONE =
    'Item Class: Waystones\nRarity: Magic\nWaystone (Tier 3)\n--------\nItem Level: 68\n--------\nUnidentified\n--------\nCan be used in a Map Device, allowing you to enter a Map. Waystones can only be used once.\n';
  const UNTIERED: readonly [string, string, string][] = [
    ['rare ring', RING, 'unidentified'],
    ['magic ring', RING.replace('Rarity: Rare', 'Rarity: Magic'), 'unidentified'],
    // EE2 disables a flask's item level (create-item-filters.ts:398-401): exactFilters turns it on for an unidentified copy.
    [
      'magic flask',
      'Item Class: Life Flasks\nRarity: Magic\nLesser Life Flask\n--------\nItem Level: 10\n--------\nUnidentified\n',
      'unidentified',
    ],
    ['rare mace 1402', readFixture(ROW_1402), 'unidentified'],
    ['magic waystone', WAYSTONE, 'waystone'],
    ['rare waystone', WAYSTONE.replace('Rarity: Magic', 'Rarity: Rare'), 'waystone'],
    [
      'unique belt',
      readFixture(
        'packages/game-data/test/fixtures/poe2/tfx/belt-unique-unidentified-single-base.txt',
      ),
      'unidentified-unique',
    ],
  ];

  it.each(UNTIERED)(
    'the %s with Unidentified (Tier 1-4) searches as its untiered copy: the same path and filters, identified "false" in the body, and a run with identified false and the unid warning',
    (label, text, path) => {
      if (deps === null) {
        throw new Error('no build deps');
      }
      const built = deps;
      const plain = traceInput(built, requestOf(text));
      if (!plain.outcome.ok || plain.outcome.value.kind !== 'input') {
        throw new Error(`${label}: no untiered input: ${JSON.stringify(plain.outcome)}`);
      }
      for (const tier of [1, 4]) {
        const name = `${label} tier ${String(tier)}`;
        const tieredText = tiered(text, tier);
        expect(tieredText, name).toContain(`Unidentified (Tier ${String(tier)})`);
        const trace = traceInput(built, requestOf(tieredText));
        const { outcome } = trace;
        if (!outcome.ok || outcome.value.kind !== 'input') {
          throw new Error(`${name}: no input: ${JSON.stringify(outcome)}`);
        }
        const { input } = outcome.value;
        expect(trace.path, name).toBe(path);
        expect(input.filters, name).toEqual(plain.outcome.value.input.filters);
        const query = buildQuery(input, input.stats);
        if (!query.ok) {
          throw new Error(`${name}: no body: ${JSON.stringify(query.error)}`);
        }
        expect(query.value.body.query.filters, name).toMatchObject({
          misc_filters: { filters: { identified: { option: 'false' } } },
        });
        const run = assembleRun(noMarket(), {
          state: newRunState(input, { tierTable: null }),
          input,
          ctx: { rates: ratesOf(), held: null },
          runId: RUN_ID,
        });
        expect([run.identified, run.unidentified], name).toEqual([false, true]);
        expect(run.warnings, name).toContain(UNID_WARNING);
      }
    },
  );

  it('a ring and a waystone with Unidentified (Tier 5) still refuse not-ported by their kind', () => {
    if (deps === null) {
      throw new Error('no build deps');
    }
    for (const [text, kind] of [
      [tiered(RING, 5), 'Unidentified Tier 5 Ring'],
      [tiered(WAYSTONE, 5), 'Unidentified Tier 5 Map'],
    ] as const) {
      expect(traceInput(deps, requestOf(text)).outcome, kind).toEqual({
        ok: false,
        error: { reason: 'not-ported', error: `item kind not ported: ${kind}` },
      });
    }
  });
});

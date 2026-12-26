// @layer module. The rung-0 selection keeps the old cloneStats rows, and over the corpus equals each expected rung0.stats.
// eslint-disable-next-line no-restricted-imports -- the test serves the generated data folder beside the bundle, which is no fixture
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ensureEe2CoreBundle } from '../../build/ensure-bundle.ts';
import { createEe2CoreLoader, type Ee2Core } from '../ee2/core.ts';
import { presetInput } from './preset-input.ts';
import { type Ee2Stat, ee2StatsOf, selectRung0Stats } from './stat-selection.ts';

const FOLDER = 'packages/game-data/test/fixtures/poe2';

const row = (over: Partial<Ee2Stat>): Ee2Stat => ({
  tradeId: ['explicit.stat_1'],
  statRef: '+# to maximum Life',
  text: '+48 to maximum Life',
  tag: 'explicit',
  sources: [{ modifier: { info: { tier: 2 } } }],
  roll: { min: 40, max: '', dp: false, goodness: 0.5 },
  disabled: true,
  ...over,
});

describe('rung-0 stat selection', () => {
  it('keeps rows with a trade id in order, enabled, and leaves out hidden rows and disabled property rows', () => {
    const kept = selectRung0Stats([
      row({ statRef: 'a', tradeId: ['explicit.stat_a'] }),
      row({ statRef: 'no-id', tradeId: [] }),
      row({ statRef: 'unknown', tradeId: undefined }),
      row({ statRef: 'hidden', hidden: 'filters.hide_ele_res' }),
      row({ statRef: 'prop-off', tag: 'property', disabled: true }),
      row({ statRef: 'prop-on', tag: 'property', disabled: false, tradeId: ['item.armour'] }),
      row({ statRef: 'b', tradeId: ['explicit.stat_b', 'explicit.stat_c'] }),
    ]);
    expect(kept.map((s) => s.statRef)).toEqual(['a', 'prop-on', 'b']);
    expect(kept.every((s) => !s.disabled && !s.hidden)).toBe(true);
    expect(kept[2]?.tradeIds).toEqual(['explicit.stat_b', 'explicit.stat_c']);
  });

  it('a hidden fractured row is searched by its own id: beside the total that hides it, and in place of a visible twin', () => {
    const kept = selectRung0Stats([
      row({ statRef: 'life', tradeId: ['explicit.stat_1'] }),
      row({ statRef: 'life', tag: 'fractured', hidden: 'x', tradeId: ['fractured.stat_1'] }),
      row({ statRef: 'total res', tag: 'pseudo', tradeId: ['pseudo.total_res'] }),
      row({ statRef: 'res', tag: 'fractured', hidden: 'x', tradeId: ['fractured.stat_2'] }),
    ]);
    expect(kept.map((s) => s.tradeIds[0])).toEqual([
      'fractured.stat_1',
      'pseudo.total_res',
      'fractured.stat_2',
    ]);
  });

  it('writes the roll ends, option and source tiers S4 reads', () => {
    const [stat] = selectRung0Stats([
      row({
        option: { value: Number.NaN },
        sources: [{ modifier: { info: { tier: 3 } } }, { modifier: { info: {} } }],
      }),
    ]);
    expect(stat).toEqual({
      tradeIds: ['explicit.stat_1'],
      text: '+48 to maximum Life',
      statRef: '+# to maximum Life',
      tag: 'explicit',
      roll: { min: 40, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
      option: null,
      sourceTiers: [3, null],
      sourceNames: [null, null],
      hidden: false,
      disabled: false,
    });
  });

  it('a whole min one step under a roll of 5 or less is the roll itself; a larger roll, a wider step, a decimal and a max stay as EE2 loosened them (R18)', () => {
    const minOf = (roll: Ee2Stat['roll']) => selectRung0Stats([row({ roll })])[0]?.roll?.min;
    expect(minOf({ value: 2, min: 1, dp: false })).toBe(2);
    expect(minOf({ value: 5, min: 4, dp: false })).toBe(5);
    expect(minOf({ value: -4, min: -5, dp: false })).toBe(-4);

    expect(minOf({ value: 6, min: 5, dp: false })).toBe(5);
    expect(minOf({ value: 35, min: 34, dp: false })).toBe(34);
    expect(minOf({ value: 4, min: 1, dp: false })).toBe(1);
    expect(minOf({ value: 2, min: 1, dp: true })).toBe(1);
    expect(minOf({ min: 1, dp: false })).toBe(1);
    expect(minOf({ value: 4, max: 5, dp: false })).toBeNull();
    expect(selectRung0Stats([row({ roll: { value: 4, max: 5, dp: false } })])[0]?.roll?.max).toBe(
      5,
    );
  });

  it('reads a numeric roll dp (EE2 1631ee20 sets 2 on the weapon crit pseudo) as a decimal roll', () => {
    const rows = ee2StatsOf([
      { ...row({}), roll: { min: 5, max: 6, dp: 2, goodness: 0.5 } },
      { ...row({}), roll: { min: 5, max: 6, dp: 0, goodness: 0.5 } },
    ]);
    expect(rows.ok && rows.value.map((r) => r.roll?.dp)).toEqual([true, false]);
  });

  it("writes each source's modifier name beside its tier in source order, null for a source with no name", () => {
    const [stat] = selectRung0Stats([
      row({
        sources: [
          { modifier: { info: { tier: 3, name: 'Rotund' } } },
          { modifier: { info: { tier: 1 } } },
          { modifier: { info: { tier: 2, name: 'of the Kaleidoscope' } } },
        ],
      }),
    ]);
    expect([stat?.sourceTiers, stat?.sourceNames]).toEqual([
      [3, 1, 2],
      ['Rotund', null, 'of the Kaleidoscope'],
    ]);
  });
});

const readerOf =
  (bundleUrl: URL) =>
  (relPath: string): Uint8Array | null =>
    new Uint8Array(readFileSync(fileURLToPath(new URL(relPath, bundleUrl))));

const ExpectedSchema = z.looseObject({
  error: z.unknown().optional(),
  parsed: z.looseObject({ rarity: z.string(), category: z.string().nullish() }).optional(),
  rung0: z.looseObject({ stats: z.array(z.string()) }).optional(),
});

const jsonOf = <T>(path: string, schema: z.ZodType<T>): T => {
  const parsed = parseJson(readFixture(path), schema, path);
  if (!parsed.ok) {
    throw new Error(`${path} does not parse`);
  }
  return parsed.value;
};

const ParsedSchema = z.looseObject({ isOk: z.function(), value: z.unknown().optional() });

describe('rung-0 stat selection corpus', () => {
  let core: Ee2Core | null = null;

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    core = await createEe2CoreLoader({ readBytes: readerOf(bundleUrl), bundleUrl })();
  }, 120_000);

  it('every parsed corpus item selects the expected rung0.stats, the plain bases none', () => {
    const names = [...readFixture(`${FOLDER}/SOURCE.md`).matchAll(/`items\/([^`]+\.txt)`/g)].map(
      ([, name = '']) => name,
    );
    expect(names).toHaveLength(250);
    let compared = 0;
    for (const name of names) {
      const expected = jsonOf(
        `${FOLDER}/expected/${name.replace(/\.txt$/, '.json')}`,
        ExpectedSchema,
      );
      if (expected.error !== undefined || expected.rung0 === undefined) {
        continue;
      }
      const parsed = ParsedSchema.parse(
        core?.parseClipboard(readFixture(`${FOLDER}/items/${name}`)),
      );
      expect(Reflect.apply(parsed.isOk, parsed, []), name).toBe(true);
      const built = presetInput((item, opts) => core?.createPresets(item, opts), {
        item: parsed.value,
        trade: { collapse: 'api', currency: null, listed: null },
        league: LeagueIdSchema.parse('Standard'),
      });
      if (!built.ok) {
        throw new Error(`${name}: ${built.error}`);
      }
      const rows = ee2StatsOf(built.value.presetStats);
      if (!rows.ok) {
        throw new Error(`${name}: ${rows.error}`);
      }
      // A waystone's PricingInput carries no selection (`searchOfMode` gives it its rows), the oracle still selected.
      const selected =
        expected.parsed?.rarity === 'Normal' &&
        expected.parsed.category !== 'Map' &&
        expected.parsed.category !== 'TowerAugment'
          ? built.value.stats
          : selectRung0Stats(rows.value);
      expect(
        selected.map((s) => s.tradeIds.join('+')),
        name,
      ).toEqual(expected.rung0.stats);
      compared += 1;
    }
    expect(compared).toBeGreaterThan(200);
  });
});

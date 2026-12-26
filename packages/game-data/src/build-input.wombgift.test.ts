// @layer module. S19 R7, AC8: a Wombgift is routed before the nameplate refusal to its own exact search, and a copy with no item level refuses; S19 AC14 (amended 11.12.2026): so is a gem with no exchange record, a lineage support included, to EE2's gem search; S19 R7 (amended 13.12.2026): so is a Test of Time Barya, to its type and area level.
// eslint-disable-next-line no-restricted-imports -- the test serves the generated data folder beside the bundle, which is no fixture (S19 R7)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { buildQuery } from '@exile-workbench/pricing';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ensureEe2CoreBundle } from '../build/ensure-bundle.ts';
import { traceInput, type BuildDeps, type BuildRequest, type InputTrace } from './build-input.ts';
import { loadBuildDeps } from './create-game-data.ts';
import { ee2Parse } from './ee2/parse.ts';
import { presetInput } from './rung0/preset-input.ts';

const REFUSALS = 'packages/game-data/test/fixtures/poe2/refusals';
const TFX = 'packages/game-data/test/fixtures/poe2/tfx';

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

/** Frost Bomb at level 20, 20% quality, corrupted: every filter EE2 builds for a gem is on. */
const corruptedTwenty = (): string =>
  readFixture(`${TFX}/skill-gem-frost-bomb.txt`)
    .replace('Level: 2', 'Level: 20 (Max)\nQuality: +20% (augmented)')
    .replace(
      'Skills can be managed in the Skills Panel.',
      'Skills can be managed in the Skills Panel.\n--------\nCorrupted',
    );

// One load for both routes, read-only to every test.
describe('exact routes before the nameplate refusal', () => {
  let deps: BuildDeps | null = null;
  const traceOf = (text: string): InputTrace => {
    if (deps === null) {
      throw new Error('no build deps');
    }
    return traceInput(deps, requestOf(text));
  };

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    deps = await loadBuildDeps({ readBytes: readerOf(bundleUrl), bundleUrl, log: () => undefined });
  }, 120_000);

  describe('wombgift', () => {
    it('rows 1409 to 1412 are exact with baseType Banded Wombgift, itemLevel 67 enabled, no rarity and empty stats, and a copy with its Item Level line removed refuses not-ported item kind not ported: Wombgifts without an item level', () => {
      for (const row of [1409, 1410, 1411, 1412]) {
        const trace = traceOf(readFixture(`${REFUSALS}/${String(row)}.txt`));
        const { outcome } = trace;
        if (!outcome.ok || outcome.value.kind !== 'input') {
          throw new Error(`${String(row)}: no input: ${JSON.stringify(outcome)}`);
        }
        const { input } = outcome.value;
        expect(
          [trace.path, input.mode, input.fallbackWithoutStats, input.stats, input.exchange],
          String(row),
        ).toEqual(['wombgift', 'exact', false, [], null]);
        expect(input.filters.searchExact.baseType, String(row)).toBe('Banded Wombgift');
        expect(input.filters.searchExact.baseTypeTrade, String(row)).toBe('Banded Wombgift');
        expect(input.filters.itemLevel, String(row)).toEqual({
          value: 67,
          max: null,
          disabled: false,
        });
        expect(input.filters.rarity, String(row)).toBeNull();
        expect(input.filters.unidentified, String(row)).toEqual({ value: false, disabled: false });
        expect(input.filters.searchExact.category, String(row)).toBeNull();
        expect(outcome.value.warnings, String(row)).toEqual([]);
        // With `identified: true` the live site answers 0 of its 263 listings (13.12.2026).
        const body = buildQuery(input, input.stats);
        expect(body.ok ? body.value.text : body.error, String(row)).toBe(
          '{"query":{"status":{"option":"securable"},"stats":[{"type":"and","filters":[]}],"filters":{"trade_filters":{"filters":{"collapse":{"option":"true"}}},"type_filters":{"filters":{"ilvl":{"min":67}}}},"type":"Banded Wombgift"},"sort":{"price":"asc"}}',
        );
      }
      const noLevel = readFixture(`${REFUSALS}/1409.txt`)
        .split(/\r?\n/)
        .filter((line) => !line.startsWith('Item Level:'))
        .join('\n');
      const trace = traceOf(noLevel);
      expect(trace.outcome).toEqual({
        ok: false,
        error: {
          reason: 'not-ported',
          error: 'item kind not ported: Wombgifts without an item level',
        },
      });
      expect(trace.path).toBeNull();
    });
  });

  describe('test of time barya', () => {
    // The layout of a 1.0 listing (13.12.2026): a Trial Coins copy whose lines no trade table EE2 has names.
    const BARYA = [
      'Item Class: Trial Coins',
      'Rarity: Normal',
      'Test of Time Barya',
      '--------',
      'Area Level: 78',
      'Sacred Water: 357',
      '--------',
      'Item Level: 75',
      '--------',
      '{ Suffix Modifier "of Justification" (Tier: 1) }',
      '+96(26-30)% to Honour Resistance',
      '--------',
      'Unmodifiable',
      '',
    ].join('\n');

    it('is an exact search by its type and its area level as a minimum, and the warning names the lines the price ignores', () => {
      const trace = traceOf(BARYA);
      const { outcome } = trace;
      if (!outcome.ok || outcome.value.kind !== 'input') {
        throw new Error(`no input: ${JSON.stringify(outcome)}`);
      }
      const { input, warnings } = outcome.value;
      expect([trace.path, input.mode, input.stats]).toEqual(['trial-coin', 'exact', []]);
      const body = buildQuery(input, input.stats);
      expect(body.ok ? body.value.text : body.error).toBe(
        '{"query":{"status":{"option":"securable"},"stats":[{"type":"and","filters":[]}],"filters":{"trade_filters":{"filters":{"collapse":{"option":"true"}}},"misc_filters":{"filters":{"area_level":{"min":78}}}},"type":"Test of Time Barya"},"sort":{"price":"asc"}}',
      );
      expect(warnings).toEqual([
        '1 line is not in the search, so the price ignores it: explicit line: +96(26-30)% to Honour Resistance',
      ]);
    });

    // The modifiers of a recorded listing: EE2 maps the first and the fifth to a stat, the other four to none.
    it('the warning names every modifier line in the copy order, those EE2 maps to a stat included', () => {
      const lines = [
        '30(5-6)% increased Movement Speed',
        'Bosses take 34(11-15)% increased Damage',
        '12(11-15)% increased quantity of Keys dropped by Monsters',
        'Monsters have 14(9-10)% chance to drop double Sacred Water',
        '8(11-8)% reduced Slowing Potency of Debuffs on You',
        '+82(26-30)% to Honour Resistance',
      ];
      const { outcome } = traceOf(
        BARYA.replace(
          /\{ Suffix Modifier[^}]*\}\n.*\n/u,
          lines.map((line) => `{ Suffix Modifier "of Test" (Tier: 1) }\n${line}\n`).join(''),
        ),
      );
      expect(
        outcome.ok && outcome.value.kind === 'input' ? outcome.value.warnings : outcome,
      ).toEqual([
        `6 lines are not in the search, so the price ignores them: explicit line: ${lines.join('; explicit line: ')}`,
      ]);
    });

    it('an implicit line is named as one, as the pass line names it', () => {
      const { outcome } = traceOf(
        BARYA.replace('{ Suffix Modifier "of Justification" (Tier: 1) }', '{ Implicit Modifier }'),
      );
      expect(
        outcome.ok && outcome.value.kind === 'input' ? outcome.value.warnings : outcome,
      ).toEqual([
        '1 line is not in the search, so the price ignores it: implicit line: +96(26-30)% to Honour Resistance',
      ]);
    });

    it('a copy with no area level, and any other trial coin, stay refused not-ported', () => {
      const errorOf = (text: string): string => {
        const { outcome } = traceOf(text);
        return outcome.ok ? 'an input' : `${outcome.error.reason}: ${outcome.error.error}`;
      };
      expect(errorOf(BARYA.replace('Area Level: 78\n', ''))).toBe(
        'not-ported: item kind not ported: Test of Time Barya without an area level',
      );
      expect(errorOf(BARYA.replace('Test of Time', 'Test of Will'))).toBe(
        'not-ported: item kind not ported: MiscMapItem',
      );
    });
  });

  describe('trial coins and socketables', () => {
    const coin = (name: string, level: number, more = ''): string =>
      `Item Class: Trial Coins\nRarity: Currency\n${name}\n--------\nArea Level: ${String(level)}\nNumber of Trials: 4\n${more}--------\nItem Level: 81\n`;
    const searchOf = (text: string) => {
      const { outcome, path } = traceOf(text);
      if (!outcome.ok || outcome.value.kind !== 'input') {
        throw new Error(`no input: ${JSON.stringify(outcome)}`);
      }
      const { input, warnings } = outcome.value;
      expect([input.mode, input.stats, input.exchange]).toEqual(['exact', [], null]);
      const body = buildQuery(input, input.stats);
      return {
        path,
        area: input.filters.areaLevel,
        body: body.ok ? body.value.text : body.error,
        warnings,
      };
    };
    const bodyOfCoin = (name: string, min: number, max: number): string =>
      `{"query":{"status":{"option":"securable"},"stats":[{"type":"and","filters":[]}],"filters":{"trade_filters":{"filters":{"collapse":{"option":"true"}}},"misc_filters":{"filters":{"area_level":{"min":${String(min)},"max":${String(max)}}}}},"type":"${name}"},"sort":{"price":"asc"}}`;

    it('both recorded Djinn Barya copies search their type between the first level of their ascendancy points and their own level, as EE2 does', () => {
      const one = searchOf(readFixture(`${TFX}/trial-coin-djinn-barya-1-trial.txt`));
      expect(one).toMatchObject({
        path: 'trial-coin',
        body: bodyOfCoin('Djinn Barya', 1, 35),
        warnings: [],
      });
      const three = searchOf(readFixture(`${TFX}/trial-coin-djinn-barya-3-trials.txt`));
      expect(three.body).toBe(bodyOfCoin('Djinn Barya', 60, 60));
    });

    it.each([
      ['Djinn Barya', 44, 1],
      ['Djinn Barya', 45, 45],
      ['Djinn Barya', 74, 60],
      ['Djinn Barya', 80, 75],
      ['Inscribed Ultimatum', 59, 1],
      ['Inscribed Ultimatum', 74, 60],
      ['Inscribed Ultimatum', 79, 75],
    ])('a %s of area level %i is searched from level %i', (name, level, min) => {
      expect(searchOf(coin(name, level)).area).toEqual({ min, max: level, disabled: false });
    });

    // EE2's own function over its `ASCENDANCY_POINTS`, which the coin's start levels copy.
    const pointsOf = (name: string, level: number): number => {
      const parsed = deps === null ? null : ee2Parse(deps.core, coin(name, level));
      if (deps === null || parsed?.ok !== true) {
        throw new Error('not parsed');
      }
      const { trade, league } = requestOf('');
      const item = { ...parsed.value, rarity: 'Normal' };
      const preset = presetInput(deps.core.createPresets, { item, trade, league });
      return z
        .looseObject({ awardedAscendancyPoints: z.looseObject({ value: z.number() }) })
        .parse(preset.ok ? preset.value.filters : null).awardedAscendancyPoints.value;
    };
    it.each([
      ['Djinn Barya', 4],
      ['Inscribed Ultimatum', 3],
    ])('a %s starts at the first level EE2 gives its points to, at every level', (name, most) => {
      const levels = Array.from({ length: 80 }, (_, i) => i + 1);
      const points = levels.map((level) => pointsOf(name, level));
      expect(new Set(points).size).toBe(most);
      expect(levels.map((level) => searchOf(coin(name, level)).area?.min)).toEqual(
        points.map((p) => points.indexOf(p) + 1),
      );
    });

    it('every line of the trial section but its area level and its number of trials is named as not searched, and a coin with no area level refuses', () => {
      for (const line of ['Deadly', 'Deadly Ultimatum', 'Victorious: x', 'Reward: Divine Orb']) {
        expect(searchOf(coin('Inscribed Ultimatum', 79, `${line}\n`)).warnings).toEqual([
          `1 line is not in the search, so the price ignores it: trial line: ${line}`,
        ]);
      }
      const { outcome } = traceOf(coin('Djinn Barya', 80).replace('Area Level: 80\n', ''));
      expect(outcome.ok ? null : outcome.error).toEqual({
        reason: 'not-ported',
        error: 'item kind not ported: Djinn Barya without an area level',
      });
    });

    it('a stack above one warns that the price is for one piece', () => {
      const stackOf = (n: number): string =>
        `Item Class: Socketable\nRarity: Currency\nSoul Core of Vizoma\n--------\nStack Size: ${String(n)}/10\n`;
      expect(searchOf(stackOf(5)).warnings).toEqual(['stack of 5: the price is for one piece']);
      expect(searchOf(stackOf(1)).warnings).toEqual([]);
    });

    it('a soul core and a rune with no exchange record search by name alone, one with a record keeps the exchange', () => {
      const named = (itemClass: string, name: string) =>
        `Item Class: ${itemClass}\nRarity: Currency\n${name}\n--------\nStack Size: 1/10\n`;
      for (const [itemClass, name] of [
        ['Socketable', 'Soul Core of Vizoma'],
        ['Augment', 'Legacy of Gatecrasher'],
      ] as const) {
        const { path, body, warnings } = searchOf(named(itemClass, name));
        expect([path, warnings]).toEqual(['socketable', []]);
        expect(body).toBe(
          `{"query":{"status":{"option":"securable"},"stats":[{"type":"and","filters":[]}],"filters":{"trade_filters":{"filters":{"collapse":{"option":"true"}}}},"type":"${name}"},"sort":{"price":"asc"}}`,
        );
      }
      expect(traceOf(readFixture(`${TFX}/exchange-soul-core.txt`)).path).toBe('exchange');
      expect(traceOf(readFixture(`${TFX}/exchange-rune.txt`)).path).toBe('exchange');
    });
  });

  describe('gem search', () => {
    const bodyOf = (text: string): { path: InputTrace['path']; body: string } => {
      const trace = traceOf(text);
      const { outcome } = trace;
      if (!outcome.ok || outcome.value.kind !== 'input') {
        throw new Error(`no input: ${JSON.stringify(outcome)}`);
      }
      const { input } = outcome.value;
      expect([input.mode, input.stats, input.exchange, input.filters.rarity]).toEqual([
        'exact',
        [],
        null,
        null,
      ]);
      const query = buildQuery(input, input.stats);
      if (!query.ok) {
        throw new Error(query.error.error);
      }
      return { path: trace.path, body: query.value.text };
    };

    // EE2's own body for this copy (pathofexile-trade.ts:588-878 over createPresets' filters from the bundle:
    // searchExact Ahn's Citadel, corrupted false, gemLevel with no value) is the same but for one member: it writes
    // `gem_level: {}` (no value, filters nothing).
    it("the lineage support gem copy Ahn's Citadel is the gem path's exact search by its type, not corrupted, no category, rarity or level", () => {
      expect(bodyOf(readFixture(`${TFX}/exchange-lineage-gem.txt`))).toEqual({
        path: 'gem',
        body: '{"query":{"status":{"option":"securable"},"stats":[{"type":"and","filters":[]}],"filters":{"trade_filters":{"filters":{"collapse":{"option":"true"}}},"misc_filters":{"filters":{"corrupted":{"option":"false"}}}},"type":"Ahn\'s Citadel"},"sort":{"price":"asc"}}',
      });
    });

    it('a skill gem below level 19 and quality 16 sends its socket count only, and a corrupted 20/20 gem its quality, level and sockets as minimums and no twice-corrupted copy', () => {
      expect(bodyOf(readFixture(`${TFX}/skill-gem-frost-bomb.txt`)).body).toBe(
        '{"query":{"status":{"option":"securable"},"stats":[{"type":"and","filters":[]}],"filters":{"trade_filters":{"filters":{"collapse":{"option":"true"}}},"misc_filters":{"filters":{"gem_sockets":{"min":3},"corrupted":{"option":"false"}}}},"type":"Frost Bomb"},"sort":{"price":"asc"}}',
      );
      expect(bodyOf(corruptedTwenty()).body).toBe(
        '{"query":{"status":{"option":"securable"},"stats":[{"type":"and","filters":[]}],"filters":{"trade_filters":{"filters":{"collapse":{"option":"true"}}},"type_filters":{"filters":{"quality":{"min":20}}},"misc_filters":{"filters":{"gem_level":{"min":20},"gem_sockets":{"min":3},"twice_corrupted":{"option":"false"}}}},"type":"Frost Bomb"},"sort":{"price":"asc"}}',
      );
    });

    // A meta gem as the game copies one (Item Class: Skill Gems; items.ndjson craftable category MetaSkillGem).
    const META =
      'Item Class: Skill Gems\nRarity: Gem\nCast on Critical\n--------\nMeta, Persistent, Buff, Trigger\nLevel: 3\n';

    it('a support gem copy and a meta gem copy each build an input and their bodies carry no identified member, while a rare ring still does', () => {
      for (const text of [readFixture(`${TFX}/exchange-lineage-gem.txt`), META]) {
        const { path, body } = bodyOf(text);
        expect([path, body.includes('"identified"')]).toEqual(['gem', false]);
      }
      expect(bodyOf(META).body).toContain('"type":"Cast on Critical"');
      const ring = traceOf(readFixture(`${TFX}/ring-normal.txt`)).outcome;
      const ringBody =
        ring.ok && ring.value.kind === 'input' ? buildQuery(ring.value.input, []) : null;
      expect(ringBody?.ok === true && ringBody.value.text.includes('"identified"')).toBe(true);
    });

    it('a gem EE2 cannot read stays refused line-not-read, and an uncut gem stays an exchange record', () => {
      const unread = traceOf(readFixture(`${TFX}/support-gem-elemental-armament.txt`));
      expect(unread.outcome.ok ? null : unread.outcome.error.reason).toBe('line-not-read');
      expect(traceOf(readFixture(`${TFX}/uncut-support-gem.txt`)).path).toBe('exchange');
    });
  });
});

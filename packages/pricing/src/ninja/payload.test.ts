// @layer unit. S8 Task 6 (R10, data NinjaPass): the payload splices every body verbatim, in table order, and parses as NinjaPass.
// S17 R5, AC5: a v2 pass over NINJA_TYPES, the unique stash overviews spliced verbatim.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  NinjaExchangeOverviewSchema,
  NinjaPassSchema,
  parseJson,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { spliceNinjaPass } from './payload.ts';

const FIXTURES = 'packages/pricing/src/ninja/fixtures/';
const fixture = (file: string): string => readFixture(`${FIXTURES}${file}`);

describe('payload', () => {
  const league = LeagueIdSchema.parse('Rise of the "Abyssal"');
  const currency = fixture('poe2-exchange-currency.json');
  const uncut = fixture('poe2-exchange-uncut-gems.json');
  const lineage = fixture('poe2-exchange-lineage-support-gems.json');

  it('splices each body byte for byte in table order and parses as NinjaPass, missing omitted when empty', () => {
    const text = spliceNinjaPass({
      league,
      firstDownloadMs: 1760140800000,
      overviews: [
        { type: 'LineageSupportGems', body: lineage },
        { type: 'Currency', body: currency },
        { type: 'UncutGems', body: uncut },
      ],
      missing: [],
    });
    for (const body of [currency, uncut, lineage]) {
      expect(text).toContain(`"overview":${body}}`);
    }
    expect(text.indexOf(currency)).toBeLessThan(text.indexOf(uncut));
    expect(text.indexOf(uncut)).toBeLessThan(text.indexOf(lineage));

    const parsed = parseJson(text, NinjaPassSchema, 'NinjaPass');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    expect(parsed.value.v).toBe(2);
    expect(parsed.value.source).toBe('poe.ninja/poe2/api/economy');
    expect(parsed.value.league).toBe(league);
    expect(parsed.value.firstDownloadMs).toBe(1760140800000);
    expect(parsed.value.overviews.map((o) => o.type)).toEqual([
      'Currency',
      'UncutGems',
      'LineageSupportGems',
    ]);
    expect('missing' in parsed.value).toBe(false);
    const currencyOverview = parseJson(currency, NinjaExchangeOverviewSchema, 'Currency');
    expect(currencyOverview.ok && parsed.value.overviews[0]?.overview).toEqual(
      currencyOverview.ok && currencyOverview.value,
    );
  });

  it('names the given-up types when there are any', () => {
    const text = spliceNinjaPass({
      league,
      firstDownloadMs: 1,
      overviews: [{ type: 'Currency', body: currency }],
      missing: ['Runes', 'Breach'],
    });
    const parsed = parseJson(text, NinjaPassSchema, 'NinjaPass');
    expect(parsed.ok && parsed.value.missing).toEqual(['Runes', 'Breach']);
  });
});

describe('spliceNinjaPass', () => {
  it('Currency and both recorded unique overviews splice into a v2 NinjaPass whose unique overview texts equal their bodies byte for byte', () => {
    const currency = fixture('poe2-exchange-currency.json');
    const flasks = fixture('poe2-stash-unique-flasks.json');
    const weapons = fixture('poe2-stash-unique-weapons.json');
    const text = spliceNinjaPass({
      league: LeagueIdSchema.parse('Forbidden Rites'),
      firstDownloadMs: 1760140800000,
      overviews: [
        { type: 'UniqueFlasks', body: flasks },
        { type: 'Currency', body: currency },
        { type: 'UniqueWeapons', body: weapons },
      ],
      missing: ['UniqueJewels'],
    });
    const parsed = parseJson(text, NinjaPassSchema, 'NinjaPass');
    expect(parsed.ok && parsed.value.v).toBe(2);
    expect(parsed.ok && parsed.value.overviews.map((o) => o.type)).toEqual([
      'Currency',
      'UniqueWeapons',
      'UniqueFlasks',
    ]);
    expect(parsed.ok && parsed.value.missing).toEqual(['UniqueJewels']);
    for (const body of [flasks, weapons]) {
      expect(text).toContain(`"overview":${body}}`);
    }
    expect(text.indexOf(weapons)).toBeLessThan(text.indexOf(flasks));
  });
});

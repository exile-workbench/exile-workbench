// @layer module. S23 R14, AC10: a Foulborn name with U+0020 or U+00A0 compares and searches undecorated, and the
// foulborn filter is set true only for the Foulborn item (patches/apt/0012), false for a plain unique.
import { beforeAll, describe, expect, it } from 'vitest';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { undecoratedName } from '@exile-workbench/contracts/foulborn';
import type { AptCore } from '../apt/core.ts';
import { ee2Parse } from '../ee2/parse.ts';
import { pricingFilters, searchFiltersOf } from '../rung0/search-filters.ts';
import { itemText, loadAptCore } from './apt-core.testkit.ts';
import { foulbornText, poe1PresetInput } from './preset-input.ts';
import { createPoe1RequestBuilder } from './request-builder.ts';

const LEAGUE = LeagueIdSchema.parse('Mercenaries');
const TRADE = { collapse: 'api', currency: null, listed: null } as const;

/** A synthetic copy of Atziri's Promise in the game's layout (`Foulborn ` decorates the name line). */
const atziri = (name: string): string =>
  [
    'Item Class: Utility Flasks',
    'Rarity: Unique',
    name,
    'Amethyst Flask',
    '--------',
    'Lasts 3.50 Seconds',
    'Consumes 35 of 35 Charges on use',
    'Currently has 0 Charges',
    '+35% to Chaos Resistance',
    '--------',
    'Requirements:',
    'Level: 68',
    '--------',
    'Item Level: 84',
    '--------',
    '{ Unique Modifier }',
    '2% of Chaos Damage Leeched as Life during Effect',
    '{ Unique Modifier — Damage, Physical, Chaos }',
    'Gain 15% of Physical Damage as Extra Chaos Damage during Effect',
    '{ Unique Modifier — Damage, Elemental, Chaos }',
    'Gain 12% of Elemental Damage as Extra Chaos Damage during Effect',
    '--------',
    'Right click to drink. Can only hold charges while in belt. Refills as you kill monsters.',
    '',
  ].join('\n');

type Read = { readonly name: unknown; readonly foulborn: unknown; readonly body: string };

const read = (core: AptCore, text: string): Read => {
  const parsed = ee2Parse(core, foulbornText(text));
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  const preset = poe1PresetInput(core, { item: parsed.value, trade: TRADE, league: LEAGUE });
  if (!preset.ok) {
    throw new Error(preset.error);
  }
  const { aptFilters, stats } = preset.value;
  const built = createPoe1RequestBuilder(core)(
    {
      game: 'poe1',
      league: LEAGUE,
      mode: 'ladder',
      fallbackWithoutStats: false,
      item: {
        rarity: 'Unique',
        category: null,
        itemClass: null,
        name: null,
        baseType: null,
        stackSize: null,
      },
      filters: searchFiltersOf(pricingFilters(aptFilters)),
      trade: TRADE,
      stats,
      excludeListingIds: [],
      exchange: null,
      aptFilters,
    },
    stats,
  );
  if (!built.ok) {
    throw new Error(built.error.error);
  }
  return {
    name: built.value.body.query.name,
    foulborn:
      typeof aptFilters === 'object' && aptFilters !== null
        ? Reflect.get(aptFilters, 'foulborn')
        : null,
    body: built.value.text,
  };
};

describe('Foulborn', () => {
  let core: AptCore | null = null;
  beforeAll(async () => {
    core = await loadAptCore();
  }, 120_000);

  it("a listing named Foulborn Atziri's Promise with U+0020 and with U+00A0 compares as Atziri's Promise, the search body holds the undecorated name, both Foulborn bodies are equal, the Foulborn search writes foulborn_item true, a plain unique writes foulborn_item false and a rare writes no foulborn_item", () => {
    if (core === null) {
      throw new Error('no APT core');
    }
    const space = read(core, atziri("Foulborn Atziri's Promise"));
    const nbsp = read(core, atziri("Foulborn\u00A0Atziri's Promise"));
    const plain = read(core, atziri("Atziri's Promise"));
    const rare = read(core, itemText('11-rare'));
    expect({
      compared: [
        undecoratedName("Foulborn Atziri's Promise"),
        undecoratedName("Foulborn\u00A0Atziri's Promise"),
      ],
      names: [space.name, nbsp.name, plain.name],
      foulborn: [space.foulborn, nbsp.foulborn, plain.foulborn, rare.foulborn],
      bodiesEqual: space.body === nbsp.body,
      foulbornOn: space.body.includes('"foulborn_item":{"option":"true"}'),
      plainOff: plain.body.includes('"foulborn_item":{"option":"false"}'),
      rareKey: rare.body.includes('foulborn_item'),
    }).toEqual({
      compared: ["Atziri's Promise", "Atziri's Promise"],
      names: ["Atziri's Promise", "Atziri's Promise", "Atziri's Promise"],
      foulborn: [{ value: true }, { value: true }, { value: false }, undefined],
      bodiesEqual: true,
      foulbornOn: true,
      plainOff: true,
      rareKey: false,
    });
  });
});

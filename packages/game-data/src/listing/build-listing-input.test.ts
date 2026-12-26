// @layer module. S12b R26, AC29, AC37-AC39: buildListingInput over each recorded fetch row builds buildInput's PricingInput and rung0Hash over the same item's text, its own id excluded, for every class the trade site lists.
// eslint-disable-next-line no-restricted-imports -- the test serves the generated data folder beside the bundle, which is no fixture
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJsonText } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ensureEe2CoreBundle } from '../../build/ensure-bundle.ts';
import { createGameData, type GameData } from '../create-game-data.ts';

const DIR = 'packages/game-data/test/fixtures/poe2/listings';
const league = LeagueIdSchema.parse('Forbidden Rites');
const trade = { collapse: 'api', currency: null, listed: null } as const;

const readerOf =
  (bundleUrl: URL) =>
  (relPath: string): Uint8Array | null =>
    new Uint8Array(readFileSync(fileURLToPath(new URL(relPath, bundleUrl))));

const PAIRS = readFixture(`${DIR}/SOURCE.md`)
  .split('\n')
  .filter((line) => line.startsWith('### '))
  .map((line) => line.slice('### '.length));

const fetchText = (name: string): string => readFixture(`${DIR}/${name}.fetch.json`);
const itemText = (name: string): string => readFixture(`${DIR}/${name}.txt`);
const jsonOf = (text: string): unknown => {
  const json = parseJsonText(text);
  if (!json.ok) {
    throw new Error(json.error);
  }
  return json.value;
};
// The rows of 13.12.2026: an item and its text by an independent writer (SOURCE.md), each in the ring's fetch row.
const ItemRowSchema = z.strictObject({
  name: z.string(),
  item: z.record(z.string(), z.unknown()),
  text: z.string(),
});
type ItemRow = z.infer<typeof ItemRowSchema>;
const ITEM_ROWS = readFixture(`${DIR}/items-1-0.ndjson`)
  .trim()
  .split('\n')
  .map((line) => ItemRowSchema.parse(jsonOf(line)));
// Gems and currency items: GGG sends them with no rarity.
const PlainRowSchema = ItemRowSchema.omit({ text: true });
const PLAIN_ROWS = readFixture(`${DIR}/no-rarity-1-0.ndjson`)
  .trim()
  .split('\n')
  .map((line) => PlainRowSchema.parse(jsonOf(line)));
const GemFactsSchema = z.looseObject({
  typeLine: z.string(),
  properties: z.array(
    z.looseObject({
      type: z.number().optional(),
      values: z.array(z.tuple([z.string(), z.number()])),
    }),
  ),
  sockets: z.array(z.unknown()).optional(),
  corrupted: z.boolean().optional(),
});
const RowSchema = z.looseObject({});
const listingOf = (item: ItemRow['item']): unknown => ({
  ...RowSchema.parse(jsonOf(fetchText('kraken-loop-pearl-ring'))),
  item,
});
const rowNamed = <T extends { readonly name: string }>(rows: readonly T[], name: string): T => {
  const row = rows.find((r) => r.name === name);
  if (row === undefined) {
    throw new Error(`no row ${name}`);
  }
  return row;
};
const itemRow = (name: string): ItemRow => rowNamed(ITEM_ROWS, name);
const plainRow = (name: string) => rowNamed(PLAIN_ROWS, name);
/** A listing with an unrevealed modifier says so; the price check only names the kind. */
const causeOf = (item: ItemRow['item']) =>
  'veiledMods' in item ? { cause: 'unrevealed-modifier' } : {};
const HashedSchema = z.array(z.looseObject({ hash: z.string() })).optional();
/** The stat numbers of every modifier line of a row (`stat.explicit.stat_3299347043`: a crafted line also answers as explicit). */
const statsOfRow = (item: ItemRow['item']): ReadonlySet<string> =>
  new Set(
    ['implicitMods', 'explicitMods', 'enchantMods', 'runeMods'].flatMap((section) =>
      (HashedSchema.parse(item[section]) ?? []).map(({ hash }) => hash.split('.').at(-1) ?? ''),
    ),
  );
const idOf = (name: string): string => /"id":"([0-9a-f]+)"/.exec(fetchText(name))?.[1] ?? '';

describe('buildListingInput', () => {
  let gameData: GameData | null = null;
  const data = (): GameData => {
    if (gameData === null) {
      throw new Error('no game data');
    }
    return gameData;
  };

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    gameData = await createGameData({
      readBytes: readerOf(bundleUrl),
      bundleUrl,
      read: (relPath) => readFixture(`packages/game-data/${relPath}`),
      log: () => undefined,
    });
  }, 120_000);

  it("for each fixture pair the PricingInput and rung0Hash equal buildInput's over the pair's item text except excludeListingIds, which holds the listing's own id", () => {
    expect(PAIRS.length).toBeGreaterThanOrEqual(8);
    for (const name of PAIRS) {
      const fromText = data().buildInput({
        itemText: itemText(name),
        unidUnique: null,
        league,
        trade,
      });
      const fromListing = data().buildListingInput({
        listing: jsonOf(fetchText(name)),
        league,
        trade,
      });
      if (!fromText.ok || fromText.value.kind !== 'input') {
        throw new Error(`${name}: the item text builds no input: ${JSON.stringify(fromText)}`);
      }
      if (!fromListing.ok || fromListing.value.kind !== 'input') {
        throw new Error(`${name}: the listing builds no input: ${JSON.stringify(fromListing)}`);
      }
      expect(fromListing.value.input, name).toEqual({
        ...fromText.value.input,
        excludeListingIds: [idOf(name)],
      });
      expect(fromListing.value.rung0Hash, name).toBe(fromText.value.rung0Hash);
    }
  });

  it('every recorded 1.0 row answers as its text does: the same PricingInput, hash and warnings, or the same refusal, whatever its class, its states and its kinds of line', () => {
    expect(ITEM_ROWS).toHaveLength(33);
    const refused: string[] = [];
    for (const { name, item, text } of ITEM_ROWS) {
      const fromText = data().buildInput({ itemText: text, unidUnique: null, league, trade });
      const fromListing = data().buildListingInput({ listing: listingOf(item), league, trade });
      if (!fromText.ok || fromText.value.kind !== 'input') {
        expect(fromListing, name).toEqual(
          fromText.ok ? fromText : { ok: false, error: { ...fromText.error, ...causeOf(item) } },
        );
        refused.push(fromText.ok ? `${name}: ${fromText.value.kind}` : fromText.error.error);
        continue;
      }
      expect(fromListing, name).toEqual({
        ok: true,
        value: {
          ...fromText.value,
          input: { ...fromText.value.input, excludeListingIds: [idOf('kraken-loop-pearl-ring')] },
        },
      });
    }
    // The price check's own refusals.
    expect(refused).toEqual([
      'item kind not ported: Mageblood',
      'item kind not ported: Veiled Staff',
      'irradiated-tablet: unique-candidates',
    ]);
  });

  it("AC37: every stat id a recorded row searches is one of the row's own hashes, pseudo totals and granted skills aside", () => {
    let checked = 0;
    for (const { name, item } of ITEM_ROWS) {
      const built = data().buildListingInput({ listing: listingOf(item), league, trade });
      const own = statsOfRow(item);
      for (const { tradeIds } of built.ok && built.value.kind === 'input'
        ? built.value.input.stats
        : []) {
        const stats = tradeIds.filter((id) => !/^(?:pseudo|skill|item)\./.test(id));
        if (stats.length > 0) {
          checked += 1;
          expect(
            stats.some((id) => own.has(id.split('.').at(-1) ?? '')),
            `${name}: ${stats.join(', ')}`,
          ).toBe(true);
        }
      }
    }
    expect(checked).toBeGreaterThan(30);
  });

  it('a jewel socket is no rune socket: a corrupted sword with one asks for no augment socket, a rune socket of the same sword asks for one', () => {
    const { item } = itemRow('longest-walk');
    const socketsOf = (type: string) => {
      const built = data().buildListingInput({
        listing: listingOf({ ...item, corrupted: true, sockets: [{ group: 0, type }] }),
        league,
        trade,
      });
      return built.ok && built.value.kind === 'input'
        ? built.value.input.filters.augmentSockets
        : built;
    };
    expect(socketsOf('jewel')).toBeNull();
    expect(socketsOf('rune')).toEqual({ min: 1, max: null, disabled: false });
  });

  it('AC42: each recorded cut gem is searched by its own name, level, quality, sockets and corruption, as its Ctrl+D copy is', () => {
    const gems = PLAIN_ROWS.filter(({ item }) => item['frameTypeId'] === 'Gem');
    expect(gems).toHaveLength(10);
    for (const { name, item } of gems) {
      const { typeLine, properties, sockets, corrupted } = GemFactsSchema.parse(item);
      const valueOf = (type: number): number | null => {
        const value = properties.find((p) => p.type === type)?.values[0]?.[0];
        return value === undefined ? null : Number.parseInt(value, 10);
      };
      const built = data().buildListingInput({ listing: listingOf(item), league, trade });
      if (!built.ok || built.value.kind !== 'input') {
        throw new Error(`${name}: ${JSON.stringify(built)}`);
      }
      const { input, warnings } = built.value;
      expect([input.mode, input.stats, warnings], name).toEqual(['exact', [], []]);
      expect(input.excludeListingIds, name).toEqual([idOf('kraken-loop-pearl-ring')]);
      const { filters } = input;
      expect(
        {
          type: filters.searchExact.baseType,
          level: filters.gemLevel?.min ?? null,
          quality: filters.quality?.min ?? null,
          sockets: filters.gemSockets?.min ?? null,
          corrupted: filters.corrupted?.value ?? null,
        },
        name,
      ).toEqual({
        type: typeLine,
        level: valueOf(5),
        quality: valueOf(6),
        sockets: sockets?.length ?? null,
        corrupted: corrupted ?? false,
      });
    }
  });

  it('AC42: a gem row rebuilt from a Ctrl+D copy searches what the copy does, and a twice corrupted one is corrupted', () => {
    const copy = readFixture(
      'packages/game-data/test/fixtures/poe2/tfx/skill-gem-whirling-slash.txt',
    );
    const { item } = plainRow('skill-gem');
    const row = {
      ...item,
      typeLine: 'Whirling Slash',
      baseType: 'Whirling Slash',
      properties: [
        { name: '[Attack], [AoESkill|AoE], [Melee]', values: [], displayMode: 0 },
        { name: 'Level', values: [['9', 0]], displayMode: 0, type: 5 },
        { name: '[Quality]', values: [['+10%', 1]], displayMode: 0, type: 6 },
      ],
      sockets: [0, 1, 2].map((group) => ({ group, type: 'gem' })),
    };
    const build = (built: ReturnType<GameData['buildInput']>) => {
      if (!built.ok || built.value.kind !== 'input') {
        throw new Error(JSON.stringify(built));
      }
      const input = { ...built.value.input, excludeListingIds: [] };
      return { input, hash: built.value.rung0Hash };
    };
    const ofText = (itemText: string) =>
      build(data().buildInput({ itemText, unidUnique: null, league, trade }));
    const ofRow = (listed: ItemRow['item']) =>
      build(data().buildListingInput({ listing: listingOf(listed), league, trade }));
    expect(ofRow(row)).toEqual(ofText(copy));
    const twice = `${copy.trimEnd()}\n--------\nTwice Corrupted\n`;
    expect(ofRow({ ...row, corrupted: true, doubleCorrupted: true })).toEqual(ofText(twice));
    expect(ofText(twice).input.filters.corrupted?.value).toBe(true);
  });

  it('AC43: a soul core, a legacy rune, a Barya and an Ultimatum are searched as the price check searches them, a relic by its own modifiers, and an exchange kind builds its exchange record', () => {
    const inputOf = (item: ItemRow['item']) => {
      const built = data().buildListingInput({ listing: listingOf(item), league, trade });
      return built.ok && built.value.kind === 'input' ? built.value.input : null;
    };
    const refusalOf = (item: ItemRow['item']): string | null => {
      const built = data().buildListingInput({ listing: listingOf(item), league, trade });
      return built.ok ? null : `${built.error.cause ?? built.error.reason}: ${built.error.error}`;
    };
    const others = PLAIN_ROWS.filter(({ item }) => item['frameTypeId'] !== 'Gem');
    expect(Object.fromEntries(others.map(({ name, item }) => [name, refusalOf(item)]))).toEqual({
      'soul-core': null,
      'legacy-rune': null,
      // EE2 949d4a76 knows Legacy of Winter's Bite (its data update of 13.12.2026), the name this row recorded as unread.
      'legacy-rune-unknown-name': null,
      'djinn-barya': null,
      ultimatum: null,
      relic: null,
    });
    const odd = { ...plainRow('legacy-rune-unknown-name').item, typeLine: 'Legacy of Nonesuch' };
    expect(refusalOf(odd)).toBe('line-not-read: line not read: Legacy of Nonesuch');
    const searched = ['soul-core', 'legacy-rune', 'djinn-barya', 'ultimatum'].map((name) => {
      const filters = inputOf(plainRow(name).item)?.filters;
      const { min, max } = filters?.areaLevel ?? {};
      return [filters?.searchExact.baseType, min, max, filters?.neverUnidentified];
    });
    expect(searched).toEqual([
      ['Soul Core of Vizoma', undefined, undefined, true],
      ['Legacy of Gatecrasher', undefined, undefined, true],
      ['Djinn Barya', 45, 51, true],
      ['Inscribed Ultimatum', 75, 80, true],
    ]);
    const relic = plainRow('relic').item;
    expect(inputOf(relic)?.stats.flatMap((stat) => stat.tradeIds)).toEqual(
      [...statsOfRow(relic)].map((id) => `sanctum.${id}`),
    );
    const { item } = plainRow('soul-core');
    const orb = { ...item, typeLine: 'Orb of Alchemy', baseType: 'Orb of Alchemy' };
    expect(inputOf(orb)?.exchange).toMatchObject({ refName: 'Orb of Alchemy', stackSize: 1 });
  });

  it('a row with an unknown member refuses unreadable-listing, a gem one too', () => {
    const causeFor = (item: ItemRow['item']) => {
      const built = data().buildListingInput({ listing: listingOf(item), league, trade });
      return built.ok ? null : built.error.cause;
    };
    expect(causeFor({ ...itemRow('crude-bow').item, unseen: true })).toBe('unreadable-listing');
    expect(causeFor({ ...plainRow('support-gem').item, sanctified: true })).toBe(
      'unreadable-listing',
    );
  });

  it('a class no row was recorded for is written from its property and left to buildInput, and a row with no class property refuses naming its base', () => {
    const ring = fetchText('kraken-loop-pearl-ring');
    const classes = {
      '[Flail]': 'Flails',
      'Ezomyte [Claw]': 'Claws',
      '[Axe|Two Hand Axe]': 'Two Hand Axes',
      'Vaal Body Armour': 'Body Armours',
      'Kalguuran [Staff]': 'Staves',
    };
    for (const [property, itemClass] of Object.entries(classes)) {
      const text = ring.replace('"name":"Ring","values":[]', `"name":"${property}","values":[]`);
      expect(text, property).not.toBe(ring);
      const built = data().buildListingInput({ listing: jsonOf(text), league, trade });
      expect(
        built.ok && built.value.kind === 'input' ? built.value.input.item : built,
        property,
      ).toMatchObject({ itemClass, category: 'Ring' });
    }
    // The ring's only property is its class.
    const classless = ring.replace(
      '"properties":[{"name":"Ring","values":[],"displayMode":0,"type":109}],',
      '',
    );
    expect(classless).not.toBe(ring);
    expect(data().buildListingInput({ listing: jsonOf(classless), league, trade })).toEqual({
      ok: false,
      error: {
        reason: 'not-ported',
        cause: 'unreadable-listing',
        error: 'trade2 listing: the trade site names no item class for Pearl Ring',
      },
    });
  });

  it('a negated wording searches its own direction: Minions Revive 48% slower, sent as -50 to -30, asks at most 50 slower, never at least -48 faster', () => {
    const ring = z
      .looseObject({ item: z.record(z.string(), z.unknown()) })
      .parse(jsonOf(fetchText('kraken-loop-pearl-ring')));
    const revive = {
      description: '[Minion|Minions] Revive 48% slower',
      hash: 'stat.explicit.stat_2639966148',
      mods: [{ magnitudes: [{ min: '-50', max: '-30' }] }],
      domain: 'explicit',
    };
    const built = data().buildListingInput({
      listing: { ...ring, item: { ...ring.item, explicitMods: [revive] } },
      league,
      trade,
    });
    const stats = built.ok && built.value.kind === 'input' ? built.value.input.stats : [];
    expect(stats.find((s) => s.tradeIds.includes('explicit.stat_2639966148'))?.roll).toMatchObject({
      min: null,
      max: 50,
      tradeInvert: true,
    });
  });

  it('a summed line whose total its mods cannot add up to, and a line of a domain no row carried, refuse unreadable-listing naming the line', () => {
    const { item } = itemRow('hoarder-s-ancestral-tiara-of-archaeology');
    const text = JSON.stringify(item);
    const variants = {
      'a line summed from mods that do not add up: 1% increased Rarity of Items found':
        text.replace(
          /"description":"\d+(% increased \[ItemRarity\|Rarity of Items\] found)"/,
          '"description":"1$1"',
        ),
      'item.explicitMods[0].domain': text.replace('"domain":"explicit"', '"domain":"scourge"'),
    };
    for (const [error, variant] of Object.entries(variants)) {
      expect(variant, error).not.toBe(text);
      const changed = z.record(z.string(), z.unknown()).parse(jsonOf(variant));
      const refused = data().buildListingInput({ listing: listingOf(changed), league, trade });
      expect(refused.ok ? null : refused.error.cause, error).toBe('unreadable-listing');
      expect(refused.ok ? '' : refused.error.error, error).toContain(error);
    }
  });

  it('an item kind buildInput refuses refuses with the same ItemRefusal reason, and a row that fails Trade2ItemSchema refuses unreadable-listing naming the path', () => {
    const name = 'storm-trap-utility-belt';
    const itemTextOfMageblood = itemText(name)
      .replace('Storm Trap', 'Mageblood')
      .replace('Rarity: Rare', 'Rarity: Unique');
    const fromText = data().buildInput({
      itemText: itemTextOfMageblood,
      unidUnique: null,
      league,
      trade,
    });
    const listing = jsonOf(
      fetchText(name)
        .replace('Storm Trap', 'Mageblood')
        .replace('"rarity":"Rare"', '"rarity":"Unique"'),
    );
    expect(fromText).toEqual({
      ok: false,
      error: { reason: 'not-ported', error: 'item kind not ported: Mageblood' },
    });
    expect(data().buildListingInput({ listing, league, trade })).toEqual(fromText);
    const planted = jsonOf(fetchText(name).replace('"item":{', '"item":{"unseen":1,'));
    const refused = data().buildListingInput({ listing: planted, league, trade });
    expect(refused.ok ? null : refused.error.cause).toBe('unreadable-listing');
    expect(refused.ok ? '' : refused.error.error).toContain('item.unseen');
  });
});

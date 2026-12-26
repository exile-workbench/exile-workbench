// @layer module. S42 R34: the round trip of the item copy writer. Each recorded copy of both games is read into a
// CopyItem, written by itemCopyOf and read by the daemon's own item reading (GameData over EE2's and APT's parsers): the
// same price input and the same rows of the parsers' presets come back, but for what CopyItem does not hold (`seen`).
import { fileURLToPath } from 'node:url';
import { LeagueIdSchema, type Game } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { ensureAptCoreBundle } from '@exile-workbench/game-data/build-apt';
import { itemCopyOf, type CopyItem, type CopyState } from '@exile-workbench/trade';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadGamesData } from '../../../start/game-data.ts';
import { copyItemOf, recordedCopies } from './recorded-copies.testing.ts';

const STATES = [
  'unmodifiable',
  'twice-corrupted',
  'corrupted',
  'mirrored',
  'split',
  'sanctified',
  'shaper',
  'elder',
  'crusader',
  'hunter',
  'redeemer',
  'warlord',
  'synthesised',
] as const satisfies readonly CopyState[];

const sorted = (values: readonly unknown[]): string[] =>
  values.map((v) => JSON.stringify(v)).toSorted((a, b) => (a < b ? -1 : Number(a > b)));

type Rows = Extract<ReturnType<NonNullable<GameData['presetRows']>>, { ok: true }>['value'];
type Stat = Rows[number]['stat'];

/** A stat without its modifiers' tiers, names and header words (its tag): no CopyItem tells them. */
const statOf = ({ tradeIds, statRef, text, roll, option, disabled }: Stat) => ({
  tradeIds,
  statRef,
  text,
  roll,
  option,
  disabled,
});

/** The parsers' row of a free prefix or suffix: no CopyItem tells an affix's slot. */
const isFreeAffix = ({ tradeIds }: Stat): boolean => tradeIds.includes('item.has_empty_modifier');

/** What the daemon reads of a copy, by member: the price input's filters, its stats, and every row of the preset. */
const seen = (gameData: GameData, itemText: string): Record<string, unknown> => {
  const req = {
    itemText,
    unidUnique: null,
    league: LeagueIdSchema.parse('Standard'),
    trade: { collapse: 'api', currency: null, listed: null },
  } as const;
  const built = gameData.buildInput(req);
  if (!built.ok || built.value.kind !== 'input') {
    return { refused: built };
  }
  const { filters, stats, mode, item, aptFilters } = built.value.input;
  const rows = gameData.presetRows?.(req);
  return {
    ...filters,
    ...(typeof aptFilters === 'object' ? aptFilters : {}),
    mode,
    item,
    warnings: built.value.warnings,
    stats: sorted(stats.map(statOf)),
    rows:
      rows?.ok === true
        ? sorted(
            rows.value.filter((r) => !isFreeAffix(r.stat)).map((r) => [statOf(r.stat), r.value]),
          )
        : rows,
  };
};

/** The members two readings differ in; a copy read on one side only is `refused` alone. */
const changedMembers = (a: Record<string, unknown>, b: Record<string, unknown>): string =>
  'refused' in a === 'refused' in b
    ? [...new Set([...Object.keys(a), ...Object.keys(b)])]
        .filter((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key]))
        .toSorted((x, y) => (x < y ? -1 : 1))
        .join()
    : 'refused';

const writtenOf = (item: CopyItem): string => {
  const written = itemCopyOf(item);
  if (!written.ok) {
    throw new Error(`${item.name ?? item.baseType}: ${written.error}`);
  }
  return written.value;
};

const countsOf = (keys: readonly string[]): Record<string, number> =>
  Object.fromEntries([...Map.groupBy(keys, (k) => k)].map(([k, all]) => [k, all.length]));

describe('the item copy writer against the parsers', () => {
  const games: Partial<Record<Game, GameData>> = {};
  beforeAll(async () => {
    const dir = fileURLToPath(new URL('../../../../../../packages/game-data/', import.meta.url));
    const bundleUrl = await ensureEe2CoreBundle();
    const aptBundleUrl = await ensureAptCoreBundle();
    const quiet = { debug: () => undefined, info: () => undefined, error: () => undefined };
    const { gameDataOf } = await loadGamesData({ dir, bundleUrl, aptBundleUrl }, quiet);
    for (const game of ['poe1', 'poe2'] as const) {
      const loaded = gameDataOf(game);
      if (!loaded.ok) {
        throw new Error(loaded.error);
      }
      games[game] = loaded.value;
    }
  }, 120_000);

  const read = (game: Game, text: string): Record<string, unknown> => {
    const gameData = games[game];
    if (gameData === undefined) {
      throw new Error(`no ${game} game data`);
    }
    return seen(gameData, text);
  };

  /** Every recorded copy of a game by what came of it: the same reading, the same refusal, or the members that differ. */
  const roundTrip = (game: Game) => {
    const copies = recordedCopies()
      .filter((copy) => copy.game === game)
      .map((copy) => ({ name: copy.name, item: copyItemOf(copy), text: copy.text }));
    const trips = copies.flatMap(({ name, item, text }) => {
      if (!item.ok) {
        return [];
      }
      const before = read(game, text);
      const changed = changedMembers(before, read(game, writtenOf(item.value)));
      return [{ name, rarity: item.value.rarity, refused: 'refused' in before, changed }];
    });
    const alike = trips.filter((t) => t.changed === '');
    return {
      same: countsOf(alike.filter((t) => !t.refused).map((t) => t.rarity)),
      sameRefusal: countsOf(alike.filter((t) => t.refused).map((t) => t.rarity)),
      changed: Object.fromEntries(
        trips.filter((t) => t.changed !== '').map((t) => [t.name, t.changed]),
      ),
      noCopyItem: countsOf(copies.flatMap(({ item }) => (item.ok ? [] : [item.error]))),
    };
  };

  it('PoE2: every recorded copy is read the same once written, a refused one with the same answer', () => {
    expect(roundTrip('poe2')).toEqual({
      same: { normal: 16, magic: 21, rare: 238, unique: 35 },
      // The recorded copy itself is refused: a kind buildInput does not price, or a name EE2's table lacks.
      sameRefusal: { normal: 1, magic: 5, rare: 7, unique: 2 },
      changed: {},
      noCopyItem: {
        'Rarity: Currency': 25,
        'Rarity: Gem': 4,
        'Rarity: Quest': 1,
        unidentified: 15,
      },
    });
  });

  it('PoE1: every recorded copy is read the same once written, but for the ones named here', () => {
    expect(roundTrip('poe1')).toEqual({
      same: { normal: 2, magic: 22, rare: 246, unique: 119 },
      sameRefusal: { rare: 1, unique: 1 },
      changed: {
        // A warrant's own sections have no place in a CopyItem: it is no equipment.
        'items/07-mercenary-warrant.txt': 'refused',
        'rung0.json mercenary-warrant-83.txt': 'refused',
        // A header's `20% Increased` scales the rolls under it: a CopyItem's line has to carry the scaled roll.
        'rung0.json edges/parser:roll-increased': 'rows',
        'rung0.json edges/parser:roll-increased-in-range': 'rows',
        'rung0.json items/two-handed-axe-8ac2740fd9.txt': 'rows,stats',
        'rung0.json nebulis-ele.txt': 'rows,stats',
        'rung0.json nebulis-fire.txt': 'rows,stats',
        // A fractured line's tier and the Foulborn header.
        'rung0.json edges/stat:fractured-t1': 'rows,stats',
        'rung0.json items/one-handed-mace-d57c5b16e3.txt': 'rows,stats',
        'rung0.json edges/stat:foulborn': 'rows,stats',
        // `Foil Unique` is no state of a CopyItem.
        'rung0.json edges/rung0:foil-unique': 'foil',
      },
      noCopyItem: {
        "Greater Brute's Arm": 1,
        'Rarity: Currency': 4,
        'Rarity: Divination Card': 2,
        'Rarity: Gem': 1,
        'Rarity: Quest': 1,
        'captured beast': 1,
        unidentified: 9,
      },
    });
  });

  it('PoE1: the defences are read from the property lines alone', () => {
    const boots = recordedCopies().find(({ name }) => name === 'items/11-rare.txt');
    const item = boots === undefined ? null : copyItemOf(boots);
    if (item?.ok !== true) {
      throw new Error('no recorded boots');
    }
    const defences = (copy: CopyItem): string[] =>
      ['item.armour', 'item.energy_shield'].filter((id) =>
        JSON.stringify(read('poe1', writtenOf(copy))['rows']).includes(id),
      );
    expect([defences(item.value), defences({ ...item.value, properties: [] })]).toEqual([
      ['item.armour', 'item.energy_shield'],
      [],
    ]);
  });

  it.each([
    {
      game: 'poe1' as const,
      // The price input carries no synthesis: only APT's parser reads it.
      reads: {
        unmodifiable: 'corrupted,fractured,mirrored',
        'twice-corrupted': 'corrupted,fractured,mirrored',
        corrupted: 'corrupted,fractured,mirrored',
        mirrored: 'fractured,mirrored',
        split: 'split',
        shaper: 'influences',
        elder: 'influences',
        crusader: 'influences',
        hunter: 'influences',
        redeemer: 'influences',
        warlord: 'influences',
        synthesised: '',
      },
    },
    {
      game: 'poe2' as const,
      reads: {
        unmodifiable: 'corrupted',
        'twice-corrupted': 'corrupted',
        corrupted: 'corrupted',
        mirrored: 'mirrored',
        sanctified: 'refused',
      },
    },
  ])('$game: what the daemon reads of each state the writer writes', ({ game, reads }) => {
    const ring: CopyItem = {
      game,
      rarity: 'rare',
      itemClass: 'Ring',
      baseType: 'Ruby Ring',
      itemLevel: 80,
      mods: { explicit: [['+40 to maximum Life']] },
    };
    const plain = read(game, writtenOf(ring));
    const found = STATES.flatMap((state) => {
      const written = itemCopyOf({ ...ring, states: [state] });
      return written.ok ? [[state, changedMembers(plain, read(game, written.value))] as const] : [];
    });
    expect(Object.fromEntries(found)).toEqual(reads);
  });
});

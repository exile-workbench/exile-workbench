// @layer module. S39 AC3 over the item tables the build ships: a name missing from the data is refused, never answered with its neighbour, for every name of both games in turn.
import { bundleReader } from '@exile-workbench/config/testing';
import { createGameData, createPoe1GameData, type ItemName } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { ensureAptCoreBundle } from '@exile-workbench/game-data/build-apt';
import { beforeAll, describe, expect, it } from 'vitest';
import { gemNames, indexedNames, indexOver, isAccepted } from './name-index.ts';

const filesOf = (bundleUrl: URL) => ({
  bundleUrl,
  read: () => null,
  readBytes: bundleReader(bundleUrl),
  log: () => undefined,
});

const nameOf = ({ entry }: ReturnType<typeof indexedNames>[number]): string =>
  entry.names[0]?.name ?? '';

/** A case takes every 8th name out in turn: all of a game in one case passed 12 s on a machine full of tests (25.12.2026). */
const PARTS = 8;

/** Each name answered with another one once it is taken out of the table; with `part`, the names of that part alone. */
const misnamed = (names: readonly ItemName[], part?: number): readonly string[] => {
  const entries = indexedNames(names);
  const taken = entries.filter((_, at) => part === undefined || at % PARTS === part);
  return taken.flatMap((removed) => {
    const name = nameOf(removed);
    const match = indexOver(entries.filter((entry) => entry !== removed)).best(name);
    return match !== null && isAccepted(match)
      ? [`${name} -> ${match.entry.names[0]?.name ?? ''}`]
      : [];
  });
};

/**
 * The pairs of real names one letter of one word apart: no rule over the letters tells the missing one from a misread
 * of the other without giving up the misreads of the archive (AC16). A new pair after a data refresh is read and listed.
 */
const ONE_LETTER_APART = {
  poe1: [
    'The Beast -> The Feast',
    'The Feast -> The Beast',
    'Decurve Bow -> Recurve Bow',
    'Recurve Bow -> Decurve Bow',
  ],
  poe2: [
    'Ringed Buckler -> Ridged Buckler',
    'Runeforged Ringed Buckler -> Runeforged Ridged Buckler',
    'Runeforged Spiked Bracers -> Runeforged Spined Bracers',
    'Spiked Bracers -> Spined Bracers',
    'Spined Bracers -> Spiked Bracers',
    'Stalking Spear -> Striking Spear',
    'Striking Spear -> Stalking Spear',
  ],
} as const;

describe('a name missing from the real item table (AC3)', () => {
  const tables: Record<'poe1' | 'poe2', readonly ItemName[]> = { poe1: [], poe2: [] };
  beforeAll(async () => {
    const poe1 = await createPoe1GameData(filesOf(await ensureAptCoreBundle()));
    const poe2 = await createGameData(filesOf(await ensureEe2CoreBundle()));
    tables.poe1 = poe1.itemNames?.() ?? [];
    tables.poe2 = poe2.itemNames?.() ?? [];
  });

  describe.each(['poe1', 'poe2'] as const)('%s', (game) => {
    it('has every name of the listed pairs', () => {
      const names = new Set(indexedNames(tables[game]).map(nameOf));

      expect(names.size).toBeGreaterThan(3000);
      expect(
        ONE_LETTER_APART[game].flatMap((pair) => pair.split(' -> ')).filter((n) => !names.has(n)),
      ).toEqual([]);
    });

    it.each(Array.from({ length: PARTS }, (_, part) => part))(
      'is refused, whichever name it is, but for the listed pairs: part %i',
      (part) => {
        const names = indexedNames(tables[game])
          .filter((_, at) => at % PARTS === part)
          .map(nameOf);
        const listed = ONE_LETTER_APART[game].filter((pair) =>
          names.some((name) => pair.startsWith(`${name} -> `)),
        );

        expect(misnamed(tables[game], part)).toEqual(listed);
      },
    );
  });

  it.each([
    ['skill', 300],
    ['support', 600],
  ] as const)('poe2: is refused among the %s gems alone too (AC17)', (kind, least) => {
    const gems = gemNames(tables.poe2, kind);

    expect(gems.length).toBeGreaterThan(least);
    expect(misnamed(gems)).toEqual([]);
  });
});

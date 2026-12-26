// @layer e2e. S42 R17: the list `uniques` on a real PoB, against PoB's own files of uniques.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { ListRow } from '../src/engine/protocol.ts';
import { sharedEngine, withEngine, xmlOf, type Vendor } from './corpus.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const withShared = sharedEngine();
const BUILDS = { pob1: 'p1-vortex', pob2: 'p2-made-two-sets' } as const;

type Told = { readonly rows: readonly ListRow[]; readonly note: string | null };

const uniquesOf = async (
  vendor: Vendor,
  slots: readonly string[],
  on = withShared,
): Promise<readonly Told[]> =>
  await on(vendor, async (ask) => {
    const told: Told[] = [];
    for (const slot of slots) {
      const answer = await ask({
        op: 'list',
        xml: xmlOf(BUILDS[vendor]),
        ask: { list: 'uniques', slot },
      });
      if (!answer.ok || 'refused' in answer.value) {
        throw new Error(`no list for ${slot}: ${JSON.stringify(answer)}`);
      }
      told.push(answer.value);
    }
    return told;
  });

/** The titles in one of PoB's files of uniques: the first line of each text. */
const titlesIn = (vendor: Vendor, file: string): readonly string[] => {
  const dir = join(import.meta.dirname, '../../../vendor', vendor, 'src/Data/Uniques');
  if (!readdirSync(dir).includes(file)) {
    throw new Error(`PoB has no file ${file}`);
  }
  const texts = readFileSync(join(dir, file), 'utf8').matchAll(/\[\[\r?\n([^\r\n]+)/g);
  return [...new Set([...texts].map(([, title]) => title ?? ''))];
};

const names = ({ rows }: Told | { readonly rows: readonly ListRow[] }): readonly string[] =>
  rows.map(({ name }) => name);
const titleOf = (name: string): string => name.slice(0, name.lastIndexOf(', '));
const sorted = (list: readonly string[]): readonly string[] =>
  list.toSorted((a, b) => (a < b ? -1 : 1));

const rowNamed = (told: Told | undefined, name: string) => {
  const row = told?.rows.find((each) => each.name === name);
  const change = row !== undefined && 'changes' in row ? row.changes[0] : undefined;
  return {
    marks: row !== undefined && 'marks' in row ? row.marks : [],
    slot: change?.kind === 'item' ? change.slot : null,
    lines: change?.kind === 'item' ? change.text.split('\n') : [],
  };
};

/** The lines of each text that name a base the item can have: PoB 2 gives nearly every helmet three. */
const basesOf = ({ rows }: Told): readonly (readonly string[])[] =>
  rows
    .flatMap((row) => ('changes' in row ? row.changes : []))
    .flatMap((change) => (change.kind === 'item' ? [change.text] : []))
    .map((text) => (text.split('\nLevelReq:')[0] ?? '').split('\n'))
    .map((lines) => lines.filter((line) => /^\{base:[\d,]+\}/u.test(line)))
    .filter((lines) => lines.length > 1);

describe('the list uniques', () => {
  it(
    "holds PoB's own that fit the slot, sorted, the same in two processes",
    async () => {
      const poe1 = await uniquesOf('pob1', ['Belt']);
      const poe2 = await uniquesOf('pob2', ['Ring 1', 'Charm 1']);

      for (const [told, vendor, file, made] of [
        // PoB makes this one itself (Data/Uniques/Special).
        [poe2[0], 'pob2', 'ring.lua', ['Grip of Kulemak']],
        [poe1[0], 'pob1', 'belt.lua', []],
      ] as const) {
        const got = names(told ?? { rows: [] });
        expect(got).toEqual(sorted(got));
        expect(sorted([...new Set(got.map(titleOf))])).toEqual(
          sorted([...titlesIn(vendor, file), ...made]),
        );
      }
      expect(poe2[1]?.rows.length).toBeGreaterThan(0);
      expect(await uniquesOf('pob2', ['Ring 1', 'Charm 1'], withEngine)).toEqual(poe2);
      expect(await uniquesOf('pob1', ['Belt'], withEngine)).toEqual(poe1);
    },
    4 * ENGINE_MS,
  );

  it(
    'names the variant it took and the league, writes the bases of an item in one order, and leaves the weapon the other hand forbids out',
    async () => {
      const [rings, offHand, helmets] = await uniquesOf('pob2', ['Ring 1', 'Weapon 2', 'Helmet']);

      const bases = basesOf(helmets ?? { rows: [], note: null });
      expect(bases.length).toBeGreaterThan(10);
      expect(bases).toEqual(bases.map(sorted));

      const blackflame = rowNamed(rings, 'Blackflame, Amethyst Ring');
      expect(blackflame).toMatchObject({ marks: ['variant: Current'], slot: 'Ring 1' });
      expect(blackflame.lines).toContain('Selected Version: 2');
      expect(rowNamed(rings, "Berek's Grip, Two-Stone Ring").marks).toEqual([
        'league: Runes of Aldur',
      ]);
      // A bow is worn in the other hand: only a quiver stands beside it.
      const types = new Set(names(offHand ?? { rows: [] }).map((name) => name.split(' ').at(-1)));
      expect(types).toEqual(new Set(['Quiver']));
    },
    ENGINE_MS,
  );
});

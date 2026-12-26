// @layer e2e. T7.2: what PoB reads in the order of a Lua table is the same in every process: the text of an item that can have several bases, in the facts, in a list and in the saved build, and a gem saved without its variant.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { Change } from '../src/engine/protocol.ts';
import { measuredOf, withEngine, xmlOf } from './corpus.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);

// Six uniques with three bases each: by chance one order in both processes is one in 6 for each of them.
const HELMETS = [
  'Veiled Mask',
  'Plumed Cap',
  'Gold Circlet',
  'Wrapped Greathelm',
  'Viper Cap',
  'Twig Circlet',
] as const;

const textOf = (base: string): string =>
  [
    ...['Rarity: UNIQUE', 'Corpus Helm', base],
    ...['Base Variant: Regular', 'Base Variant: Runeforged', 'Base Variant: Runemastered'],
    ...['Selected Base Variant: 1'],
    ...[`{base:1}${base}`, `{base:2}Runeforged ${base}`, `{base:3}Runemastered ${base}`],
    ...['Sockets: S', 'Rune: None', 'Implicits: 0', '+50 to maximum Life'],
  ].join('\n');

/** Each helmet put on, and a rune put into it: PoB then writes the text the build is saved with. */
const told = async () =>
  await withEngine('pob2', async (ask) => {
    const all = [];
    for (const base of HELMETS) {
      const changes: readonly Change[] = [
        { kind: 'item', slot: 'Helmet', text: textOf(base), carry: [] },
        { kind: 'rune', slot: 'Helmet', socket: 1, rune: 'Greater Body Rune' },
      ];
      const { facts, xml } = measuredOf(
        await ask({ op: 'measure', xml: xmlOf('p2-made-two-sets'), changes }),
      );
      const list = await ask({ op: 'list', xml, ask: { list: 'items', slot: 'Helmet' } });
      all.push({ base, worn: facts.items.find(({ slot }) => slot === 'Helmet')?.text, xml, list });
    }
    return all;
  });

describe('the text of an item with several bases', () => {
  it(
    'is the same in two processes: in the facts, the list of items and the saved build',
    async () => {
      const first = await told();

      for (const { base, worn, xml } of first) {
        const bases = [
          `{base:1}${base}`,
          `{base:2}Runeforged ${base}`,
          `{base:3}Runemastered ${base}`,
        ].join('\n');
        expect(worn).toContain(bases);
        expect(xml).toContain(bases);
      }
      expect(await told()).toEqual(first);
    },
    2 * ENGINE_MS,
  );
});

describe('a gem saved without its variant', () => {
  it(
    'is the plain one, as a transfigured one shares its id',
    async () => {
      const { facts } = await withEngine('pob1', async (ask) =>
        measuredOf(await ask({ op: 'measure', xml: xmlOf('p1-cospri-coc'), changes: [] })),
      );

      const names = facts.skillGroups.flatMap(({ gems }) => gems.map(({ name }) => name));
      expect(names.filter((name) => name.startsWith('Vaal Righteous Fire'))).toEqual([
        'Vaal Righteous Fire',
      ]);
    },
    ENGINE_MS,
  );
});

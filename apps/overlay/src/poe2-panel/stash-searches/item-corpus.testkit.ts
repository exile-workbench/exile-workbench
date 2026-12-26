// The PoE2 item texts the stash searches are tested on: the recorded copies, and every item of EE2's 1.0 data by name.
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { readEe2Tables } from '@exile-workbench/game-data/build-supplement';

const FIXTURES = 'packages/game-data/test/fixtures/poe2';
const EE2_DATA = '../../../../../vendor/ee2/renderer/public/data/en/';

export type Item = { readonly id: string; readonly text: string };
export type Ee2Item = Item & { readonly tags: readonly string[]; readonly category: string };

/** Every recorded PoE2 item text the two source lists name, by folder and file; tfx/ holds one PoE1 ring. */
export const recordedItems = (): readonly Item[] => {
  const copies = readFixture(`${FIXTURES}/SOURCE.md`).matchAll(
    /^\| `((?:items|tfx)\/[\w-]+\.txt)`/gmu,
  );
  const refusals = readFixture(`${FIXTURES}/refusals/SOURCE.md`).matchAll(/^\| `([\w-]+\.txt)`/gmu);
  return [
    ...[...copies].map((m) => m[1] ?? ''),
    ...[...refusals].map((m) => `refusals/${m[1] ?? ''}`),
  ]
    .filter((id) => !id.startsWith('tfx/poe1-'))
    .toSorted((a, b) => (a < b ? -1 : 1))
    .map((id) => ({ id, text: readFixture(`${FIXTURES}/${id}`) }));
};

const ee2Row = z.object({
  // A few unique rows of EE2's data carry no name.
  refName: z.string().optional(),
  namespace: z.string(),
  tags: z.array(z.string()),
  craftable: z.object({ category: z.string() }).optional(),
  augment: z.array(z.object({ string: z.string() })).optional(),
});

/** The item class of the kinds the searches name; any other EE2 category stands under its own name. */
const classOf = (category: string): string => {
  const classes: Readonly<Record<string, string>> = { Map: 'Waystones', SoulCore: 'Augment' };
  return classes[category] ?? category;
};

/** Every item of EE2's 1.0 data as a copy of its class, its name and its augment lines. */
export const ee2Items = (): readonly Ee2Item[] =>
  readEe2Tables(fileURLToPath(new URL(EE2_DATA, import.meta.url)))
    .items.split('\n')
    .filter((line) => line !== '')
    .flatMap((line) => {
      const row = parseJson(line, ee2Row, 'EE2 items.ndjson');
      if (!row.ok) {
        throw new Error(`EE2's items.ndjson has an unread row: ${line.slice(0, 200)}`);
      }
      const { refName, namespace, tags, craftable, augment = [] } = row.value;
      if (refName === undefined || namespace !== 'ITEM') {
        return [];
      }
      const category = craftable?.category ?? 'none';
      const augments = augment.map((stat) => stat.string.replaceAll('#', '30'));
      const lines = [`Item Class: ${classOf(category)}`, 'Rarity: Currency', refName, ...augments];
      return [{ id: refName, tags, category, text: lines.join('\n') }];
    });

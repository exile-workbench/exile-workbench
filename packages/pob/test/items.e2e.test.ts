// @layer e2e. S41 AC56: a row and an item as a command answers them, whole by their strict schemas, with every field filled by a corpus build.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ItemSchema, SpareItemSchema } from '../src/engine/item-schema.ts';
import type { EquippedItem, SpareItem } from '../src/engine/protocol.ts';
import type { Row } from '../src/measure/row.ts';
import { plain } from './kinds-items.testkit.ts';
import { withPob, type Opened } from './pob.testkit.ts';
import { changed, loaded, ranked, rankedList, swapGem, wear } from './rank.testkit.ts';

const THIEFS_TORMENT = [
  ...['Rarity: UNIQUE', "Thief's Torment", 'Prismatic Ring', 'Implicits: 0'],
  "Can't use other Rings",
].join('\n');
const POB_MS = loadScaledMs(120_000);

const itemsOf = async (pob: Opened, id: string): Promise<readonly unknown[]> => {
  const { data } = await pob.answered('show', { build_id: id, part: 'items' });
  return z.object({ items: z.array(z.unknown()) }).parse(data).items;
};

const isFilled = (value: unknown): boolean =>
  value !== null && value !== '' && value !== 0 && !(Array.isArray(value) && value.length === 0);

/** The fields no one of `all` fills. */
const unfilled = (all: readonly (EquippedItem | SpareItem | Row)[]): readonly string[] =>
  [...new Set(all.flatMap((each) => Object.keys(each)))].filter(
    (field) => !all.some((each) => isFilled(new Map(Object.entries(each)).get(field))),
  );

const asked = async (pob: Opened) => {
  const flameblast = await loaded(pob, 'p2-flameblast');
  const items = [];
  for (const corpus of ['p1-perforate', 'p1-cospri-coc', 'p2-made-two-sets']) {
    items.push(...(await itemsOf(pob, await loaded(pob, corpus))));
  }
  // No build of the corpus wears an item with a jewel socket, or one that forbids the slot of another.
  const dressed = await changed(pob, flameblast, [
    wear('Gloves', plain('Vaal Gloves', 'Sockets: S J')),
    wear('Ring 1', THIEFS_TORMENT),
  ]);
  items.push(...(await itemsOf(pob, dressed)));
  const { rows } = await ranked(pob, flameblast, {
    'a ring with an unread line': [wear('Ring 1', plain('Iron Ring', 'Birds sing'))],
    'a plain amulet': [wear('Amulet', plain('Azure Amulet'))],
    'a carried anoint': [wear('Amulet', plain('Azure Amulet'), 'anoint')],
    'the same build': [{ kind: 'anoint', notable: 'Gem Enthusiast' }],
    'a support that fits nothing': [swapGem('Flameblast', 'Considered Casting', 'Rage I')],
    'a passive': [{ kind: 'passive', add: 'Illuminated Crown' }],
    'no such slot': [{ kind: 'empty', slot: 'Tail' }],
  });
  const { rows: listRows } = await rankedList(pob, flameblast, { list: 'items', slot: 'Ring 1' });
  return { items, rows: [...rows, ...listRows] };
};

describe('a row and an item', () => {
  let got: Awaited<ReturnType<typeof asked>>;
  beforeAll(async () => {
    got = await withPob(asked);
  }, POB_MS);

  it('pass their strict schema and every field is filled by a corpus build', () => {
    const items = got.items.map((item) => z.union([ItemSchema, SpareItemSchema]).parse(item));
    // The schema drops a field it does not know, so one that came through would differ here.
    expect(got.items).toEqual(items);
    expect(items.length).toBeGreaterThan(40);
    expect(unfilled(items)).toEqual([]);
    // Each row went through its strict schema in the test kit.
    expect(unfilled(got.rows)).toEqual([]);
  });
});

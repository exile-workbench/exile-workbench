// @layer e2e. S41 AC10, AC58: a new item without what the worn one carries, through `try`, `rank`, `change` and `stats` on the real PoB.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { valueOf, type AnswerValue } from '../src/answers/value.ts';
import type { MeasuredRow } from '../src/measure/row.ts';
import { withPob, type Opened } from './pob.testkit.ts';
import { plain, rare } from './kinds-items.testkit.ts';
import { changed, endsOf, loaded, ranked, tried, wear } from './rank.testkit.ts';

const POB_MS = loadScaledMs(120_000);

// The anoint this build wears moves no number: it wears one that does.
const WORN = 'Exposed to the Inferno';
const WORN_ANOINT = `Allocates ${WORN}`;
const CORRUPTION = '+1% to all Maximum Elemental Resistances';
const amulet = (base: string, ...enchants: readonly string[]): string =>
  rare(
    base,
    `Implicits: ${String(enchants.length)}`,
    ...enchants.map((line) => `{enchant}${line}`),
    '+40 to maximum Life',
  );
const PLAIN = amulet('Azure Amulet');
const ONE_SOCKET = rare('Vaal Gloves', 'Sockets: S', 'Implicits: 0', '+40 to maximum Life');

type Moved = Readonly<Record<string, AnswerValue>>;

/** The outputs a row moved, as `stats` answers them for the build `change` makes of the same changes. */
const statsAfter = async (
  pob: Opened,
  id: string,
  { row, changes }: { readonly row: MeasuredRow; readonly changes: Parameters<typeof tried>[2] },
): Promise<Moved> => {
  const made = await changed(pob, id, changes);
  const read = await pob.outputs(
    made,
    row.moved.map(({ name }) => name),
  );
  return Object.fromEntries(row.moved.map(({ name }) => [name, valueOf(read.get(name))]));
};

const ofPoe2 = async (pob: Opened) => {
  const anoint = { kind: 'anoint', notable: WORN } as const;
  const id = await changed(pob, await loaded(pob, 'p2-flameblast'), [anoint]);
  const asked = {
    'as it reads': [wear('Amulet', PLAIN)],
    carried: [wear('Amulet', PLAIN, 'anoint')],
    'with the anoint in its text': [wear('Amulet', amulet('Azure Amulet', WORN_ANOINT))],
  };
  const [reads, carried] = [
    await tried(pob, id, asked['as it reads']),
    await tried(pob, id, asked.carried),
  ];
  const corrupted = await changed(pob, id, [
    wear('Amulet', `${amulet('Azure Amulet', CORRUPTION, WORN_ANOINT)}\nCorrupted`),
  ]);
  return {
    ...{ reads, carried },
    list: await ranked(pob, id, asked),
    statsOfReads: await statsAfter(pob, id, { row: reads.row, changes: asked['as it reads'] }),
    statsOfCarried: await statsAfter(pob, id, { row: carried.row, changes: asked.carried }),
    offCorrupted: await tried(pob, corrupted, asked.carried),
    gloves: await tried(pob, id, [wear('Gloves', ONE_SOCKET, 'runes')]),
  };
};

const ofPoe1 = async (pob: Opened) => {
  const id = await loaded(pob, 'p1-vortex');
  const citrine = plain('Citrine Amulet', '+40 to maximum Life');
  return ranked(pob, id, {
    'as it reads': [wear('Amulet', citrine)],
    carried: [wear('Amulet', citrine, 'anoint')],
    'with the anoint in its text': [
      wear(
        'Amulet',
        rare(
          'Citrine Amulet',
          'Implicits: 1',
          '{crafted}Allocates Prodigal Perfection',
          '+40 to maximum Life',
        ),
      ),
    ],
  });
};

const CARRIED = 'carried over from the old item: anoint ';

describe('PoE2', () => {
  let got: Awaited<ReturnType<typeof ofPoe2>>;
  beforeAll(async () => {
    got = await withPob(ofPoe2);
  }, POB_MS);

  describe('an amulet without an anoint', () => {
    it('is measured as it reads, and with the worn anoint when asked', () => {
      const { reads, carried, list } = got;
      expect(reads.row.leftBehind).toEqual([{ kind: 'anoint', text: WORN_ANOINT }]);
      expect(reads.row.assumed).toEqual([]);
      expect(reads.text).toContain(
        `Gone with the old item:\n- Anoint of the old item: ${WORN_ANOINT}, gone`,
      );
      expect(carried.row.leftBehind).toEqual([]);
      expect(carried.row.assumed).toEqual([`${CARRIED}${WORN_ANOINT}`]);
      expect(carried.text).toContain(`Measured with:\n- ${CARRIED}${WORN_ANOINT}`);
      expect(endsOf(carried.row)).toEqual(endsOf(list.measured('with the anoint in its text')));
      expect(endsOf(carried.row)).not.toEqual(endsOf(reads.row));
    });

    it('has the same two numbers in `rank`, and in `stats` of the build `change` makes', () => {
      const { reads, carried, list, statsOfReads, statsOfCarried } = got;
      expect(list.measured('as it reads').moved).toEqual(reads.row.moved);
      expect(list.measured('as it reads').columns).toEqual(reads.row.columns);
      expect(list.measured('carried').moved).toEqual(carried.row.moved);
      expect(statsOfReads).toEqual(endsOf(reads.row));
      expect(statsOfCarried).toEqual(endsOf(carried.row));
      expect(list.linesOf('as it reads')).toContain(
        `Left behind on the worn item, not in these numbers: anoint ${WORN_ANOINT}`,
      );
    });
  });

  describe('carry', () => {
    it('places the anoint alone and adds no socket', () => {
      const { offCorrupted, gloves } = got;
      expect(offCorrupted.row.assumed).toEqual([`${CARRIED}${WORN_ANOINT}`]);
      expect(offCorrupted.row.leftBehind).toEqual([{ kind: 'implicit', text: CORRUPTION }]);
      // The worn gloves hold two of this rune and raise it by 60 %, the new ones have one socket and do not.
      expect(gloves.row.assumed).toEqual([
        'carried over from the old item: rune Greater Glacial Rune',
      ]);
      expect(gloves.row.leftBehind).toEqual(
        [
          'Bonded: +64 to maximum Life',
          'Bonded: +64 to maximum Mana',
          '+57% to Cold Resistance',
        ].map((text) => ({ kind: 'rune', text })),
      );
    });
  });
});

describe('PoE1', () => {
  let list: Awaited<ReturnType<typeof ofPoe1>>;
  beforeAll(async () => {
    list = await withPob(ofPoe1);
  }, POB_MS);

  it('an amulet is measured as it reads, and with the worn anoint when asked', () => {
    const worn = 'Allocates Prodigal Perfection';
    const [reads, carried] = [list.measured('as it reads'), list.measured('carried')];
    expect(reads.leftBehind).toEqual([{ kind: 'anoint', text: worn }]);
    expect(carried.assumed).toEqual([`${CARRIED}${worn}`]);
    expect(carried.moved).toEqual(list.measured('with the anoint in its text').moved);
    expect(carried.moved).not.toEqual(reads.moved);
  });
});

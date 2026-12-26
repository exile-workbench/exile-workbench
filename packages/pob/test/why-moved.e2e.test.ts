// @layer e2e. S44 AC17, AC18, AC20, AC21: what moved a number between two states of a build on the real PoB, or why it stands still.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { valueOf } from '../src/answers/value.ts';
import { ordinal } from '../src/builds/build-id.ts';
import type { AskedChange } from '../src/changes/change.ts';
import type { Explanation, Moved, MovedLine } from '../src/why/explanation.ts';
import { expectedOutputs } from './corpus.testkit.ts';
import { sharedPobs, type Opened } from './pob.testkit.ts';
import { stillCases } from './popups.testkit.ts';
import { changed, loaded, wear } from './rank.testkit.ts';
import { movedOf, whyOf } from './why.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const { withPob } = sharedPobs();

const empty = (slot: string): AskedChange => ({ kind: 'empty', slot });

/** Every line of an answer in words, one a line. */
const linesOf = ({ sources }: Explanation): readonly string[] =>
  sources.flatMap(({ name, lines }) =>
    lines.map(({ group, modifier, text, value }) =>
      JSON.stringify([name, group, modifier, text, value]),
    ),
  );

const endOf = (lines: readonly MovedLine[], end: 'before' | 'after'): readonly string[] =>
  lines.flatMap(({ source, line, [end]: value }) =>
    value === null
      ? []
      : [JSON.stringify([source.name, line.group, line.modifier, line.text, value])],
  );

/** What `rows` hold more than `others`, two equal ones counted apart. */
const beyond = (rows: readonly string[], others: readonly string[]): readonly string[] => {
  const left = [...others];
  return rows
    .filter((row) => {
      const at = left.indexOf(row);
      if (at === -1) {
        return true;
      }
      left.splice(at, 1);
      return false;
    })
    .toSorted(ordinal);
};

type BothEnds = { readonly before: readonly string[]; readonly after: readonly string[] };

const toldLines = ({ came, gone, changed: resized }: Moved): BothEnds => {
  const all = [...came, ...gone, ...resized];
  return {
    before: endOf(all, 'before').toSorted(ordinal),
    after: endOf(all, 'after').toSorted(ordinal),
  };
};

type WhatIf = {
  readonly corpus: string;
  readonly output: string;
  /** The id of the corpus case. */
  readonly after: string;
  readonly changes: readonly AskedChange[];
};
const whatIfs = (): readonly WhatIf[] => [
  {
    ...{ corpus: 'p2-flameblast', output: 'Mana', after: 'remove Raw Mana' },
    changes: [{ kind: 'passive', remove: 3567 }],
  },
  {
    ...{ corpus: 'p2-flameblast', output: 'CombinedDPS', after: 'empty Weapon 1' },
    changes: [empty('Weapon 1')],
  },
  {
    ...{ corpus: 'p1-vortex', output: 'Life', after: 'empty Body Armour' },
    changes: [empty('Body Armour')],
  },
];

describe('a what-if', () => {
  it.each(whatIfs())(
    'names the lines that changed and none that stayed, $output of $corpus, $after',
    async ({ corpus, output, after, changes }) => {
      await withPob(async (pob) => {
        const id = await loaded(pob, corpus);
        const { moved } = await movedOf(pob, { build_id: id, output, changes });
        // The same two states, each asked by itself.
        const linesAt = async (build: string): Promise<readonly string[]> =>
          linesOf((await whyOf(pob, { build_id: build, output, measure_top: 0 })).data);

        const was = await linesAt(id);
        const is = await linesAt(await changed(pob, id, changes));

        const told = toldLines(moved);
        expect(told).toEqual({ before: beyond(was, is), after: beyond(is, was) });
        expect([...told.before, ...told.after]).not.toEqual([]);
        expect([moved.before, moved.after]).toEqual([
          valueOf(expectedOutputs(corpus).get(output)),
          valueOf(expectedOutputs(corpus, after).get(output)),
        ]);
        expect(moved.terms.filter((term) => term.before === term.after)).toEqual([]);
      });
    },
    ENGINE_MS,
  );
});

describe('the jewel whose removal raises the damage', () => {
  it(
    'is explained by a line or a term that moved, both ends rebuilt',
    async () => {
      await withPob(async (pob) => {
        const { moved } = await movedOf(pob, {
          build_id: await loaded(pob, 'p2-flameblast'),
          ...{ output: 'CombinedDPS', changes: [empty('Jewel 21984')] },
        });

        const ends = [
          expectedOutputs('p2-flameblast').get('CombinedDPS'),
          expectedOutputs('p2-flameblast', 'empty Jewel 21984').get('CombinedDPS'),
        ];
        expect([moved.before, moved.after]).toEqual(ends.map(valueOf));
        expect(Number(ends[1])).toBeGreaterThan(Number(ends[0]));
        expect([moved.proofs.before.kind, moved.proofs.after.kind]).toEqual(['rebuilt', 'rebuilt']);
        const { came, gone, changed: resized, terms } = moved;
        expect([...came, ...gone, ...resized, ...terms]).not.toEqual([]);
      });
    },
    ENGINE_MS,
  );
});

type Still = ReturnType<typeof stillCases>[number];
type Ringed = { readonly id: string; readonly changes: readonly AskedChange[] };

/** The build with the bare ring on, and the change that puts the line of the case on it. */
const ringOf = async (pob: Opened, { build, slot, ring, line }: Still): Promise<Ringed> => ({
  id: await changed(pob, await loaded(pob, build), [wear(slot, ring)]),
  changes: [wear(slot, `${ring}\n${line}`)],
});

const wholeCases = (): readonly Still[] => stillCases('pob2').filter(({ rest }) => rest === null);

describe('the corpus cases that do not move', () => {
  it(
    'have their five reasons',
    async () => {
      await withPob(async (pob) => {
        const reasons: Record<string, string | undefined> = {};
        const told: unknown[] = [];
        for (const each of wholeCases()) {
          const { id, changes } = await ringOf(pob, each);
          const { moved } = await movedOf(pob, { build_id: id, output: each.asks, changes });
          reasons[each.id] = moved.still?.code;
          told.push([each.id, moved.before, moved.after]);
        }

        expect(reasons).toEqual({
          life: 'fixed',
          'cold resistance': 'at-cap',
          'damage on low life': 'condition-off',
          'attack damage': 'other-skills',
          'cold damage': 'on-nothing',
        });
        expect(told).toEqual(
          wholeCases().map(({ id, asks, before, after }) => [
            id,
            valueOf(before.get(asks)),
            valueOf(after.get(asks)),
          ]),
        );
      });
    },
    ENGINE_MS,
  );
});

/** The text of a reason may name the change it was asked with, its code may not differ. */
const withCode = (moved: Omit<Moved, 'row'>): object => ({
  ...moved,
  still: moved.still?.code ?? null,
});

describe('against the parent', () => {
  it(
    'says what the same changes say',
    async () => {
      await withPob(async (pob) => {
        const flameblast = await loaded(pob, 'p2-flameblast');
        const asks: (Ringed & { readonly output: string })[] = [
          { output: 'CombinedDPS', id: flameblast, changes: [empty('Jewel 21984')] },
        ];
        // One reason S41 knows, one only the formula does.
        for (const each of wholeCases().filter(({ id }) =>
          ['damage on low life', 'cold damage'].includes(id),
        )) {
          asks.push({ output: each.asks, ...(await ringOf(pob, each)) });
        }
        for (const { output, id, changes } of asks) {
          const { row, ...same } = (await movedOf(pob, { build_id: id, output, changes })).moved;
          const made = await changed(pob, id, changes);
          const { moved } = await movedOf(pob, { build_id: made, output, against_id: id });

          expect(withCode(moved), output).toEqual({ ...withCode(same), row: null });
          expect(row, output).not.toBeNull();
        }
      });
    },
    ENGINE_MS,
  );
});

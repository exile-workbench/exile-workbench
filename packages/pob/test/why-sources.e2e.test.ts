// @layer e2e. S44 AC10, AC22, AC28, AC33: the things an answer of `why` names on the real PoB, how each is taken off, and the lines that give nothing or were read in part.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { ordinal } from '../src/builds/build-id.ts';
import type { AskedChange } from '../src/changes/change.ts';
import type { Explanation, Source } from '../src/why/explanation.ts';
import { sharedPobs, withPob, type Opened } from './pob.testkit.ts';
import { stillCases } from './popups.testkit.ts';
import { loaded, wear } from './rank.testkit.ts';
import { movedOf, textOf, whyOf } from './why.testkit.ts';

const SOURCES_MS = loadScaledMs(120_000);
const ENGINE_MS = loadScaledMs(60_000);
const { withPob: withShared } = sharedPobs();

// An option is named with its value, so only its place tells that it is the same one.
const thingOf = ({ kind, name, where }: Source): string =>
  kind === 'option' ? where : `${kind} ${name}, ${where}`;

type Removable = {
  readonly output: string;
  readonly thing: string;
  readonly asked: readonly AskedChange[];
};

/** Every thing behind `outputs` that can be taken off, each once. */
const removables = async (
  pob: Opened,
  id: string,
  outputs: readonly string[],
): Promise<readonly Removable[]> => {
  const found = new Map<string, Removable>();
  for (const output of outputs) {
    const { data } = await whyOf(pob, { build_id: id, output, measure_top: 0 });
    for (const source of data.sources) {
      const thing = thingOf(source);
      if (source.asked !== null && !found.has(thing)) {
        found.set(thing, { output, thing, asked: source.asked });
      }
    }
  }
  return [...found.values()];
};

/** One of every kind of change: all of them take minutes. */
const oneOfEach = (all: readonly Removable[]): readonly Removable[] =>
  [...Map.groupBy(all, ({ asked }) => asked.map(({ kind }) => kind).join()).values()].flatMap(
    (same) => same.slice(0, 1),
  );

/** What is wrong with the build without the thing, empty when it was taken off and is gone. */
const wrongWithout = async (
  pob: Opened,
  id: string,
  { output, thing, asked }: Removable,
): Promise<readonly string[]> => {
  // `changes` go the way of `try`, and the row of `try` comes with the answer to the changed build.
  const answer = await movedOf(pob, { build_id: id, output, changes: asked }).catch(
    (error: unknown) => `${thing}: ${String(error)}`,
  );
  if (typeof answer === 'string') {
    return [answer];
  }
  const { data, moved } = answer;
  if (moved.row?.status !== 'measured') {
    return [`${thing}: ${moved.row?.status ?? 'no row'}`];
  }
  return data.sources.some((source) => thingOf(source) === thing)
    ? [`${thing} is still there`]
    : [];
};

describe('every change of a source', () => {
  it.each([
    { corpus: 'p2-flameblast', kinds: ['custom-mods', 'empty', 'gem', 'passive'] },
    { corpus: 'p1-vortex', kinds: ['anoint', 'config', 'empty', 'gem', 'passive'] },
  ])(
    'is taken by try and the source is gone after it, $corpus',
    async ({ corpus, kinds }) => {
      await withShared(async (pob) => {
        const id = await loaded(pob, corpus);
        const all = oneOfEach(await removables(pob, id, ['damage', 'Speed']));
        const wrong: string[] = [];
        for (const each of all) {
          wrong.push(...(await wrongWithout(pob, id, each)));
        }

        expect(wrong).toEqual([]);
        expect(
          [...new Set(all.flatMap(({ asked }) => asked.map(({ kind }) => kind)))].toSorted(ordinal),
        ).toEqual(kinds);
      });
    },
    SOURCES_MS,
  );
});

const caseOf = (id: string): ReturnType<typeof stillCases>[number] => {
  const found = stillCases('pob2').find((each) => each.id === id);
  if (found === undefined) {
    throw new Error(`the corpus has no case ${id}`);
  }
  return found;
};

type Told = {
  readonly text: string;
  readonly data: Pick<Explanation, 'off' | 'notRead'>;
};
const NOTHING: Told = { text: '', data: { off: [], notRead: [] } } as const;

describe('a ring with three lines', () => {
  const told: Told[] = [];
  // One ring with the lines of three cases, and the answers about the speed and the damage of the build that wears it.
  beforeAll(async () => {
    const cases = ['a line read in part', 'damage on low life', 'attack damage'].map(caseOf);
    const { build, slot, ring } = caseOf('a line read in part');
    await withShared(async (pob) => {
      const made = await pob.made('change', {
        build_id: await loaded(pob, build),
        changes: [wear(slot, [ring, ...cases.map(({ line }) => line)].join('\n'))],
      });
      for (const output of ['Speed', 'damage']) {
        const asked = { build_id: made, output, measure_top: 0 };
        told.push({ data: (await whyOf(pob, asked)).data, text: await textOf(pob, asked) });
      }
    });
  }, ENGINE_MS);

  describe('a line read in part', () => {
    it('is told with what was left out', () => {
      const { line, rest } = caseOf('a line read in part');
      // The answer tells it without the blanks at its ends.
      const left = rest?.trim() ?? '';

      const [{ text, data } = NOTHING] = told;

      expect(data.notRead.filter((each) => each.line === line).map((each) => each.rest)).toEqual([
        left,
      ]);
      expect(text).toContain('Nobody knows which number it would move');
      expect(text).toContain(`- "${line}" of `);
      expect(text).toContain(`left out: "${left}"`);
    });
  });

  describe('a line that gives nothing now', () => {
    it.each([
      ['damage on low life', 'it counts only under a condition that is not met: Low Life'],
      ['attack damage', 'it counts for other skills or hits: Attack'],
    ])('is listed with its reason, %s', (id, reason) => {
      const { line } = caseOf(id);

      const [, { text, data } = NOTHING] = told;

      const off = data.off.filter((each) => each.line === line);
      expect(off.map((each) => each.reason)).toEqual([reason]);
      expect(off[0]?.of).toMatch(/\(Ring 1\)$/u);
      expect(text).toContain(`- "${line}" of ${off[0]?.of ?? ''}: ${reason}`);
    });
  });
});

describe('one question in two processes', () => {
  it.each(['p2-flameblast', 'p1-vortex'])(
    'gives the same bytes, %s',
    async (corpus) => {
      const ask = async (on: typeof withPob): Promise<string> =>
        await on(async (pob) =>
          JSON.stringify(
            await pob.answered('why', {
              ...{ build_id: await loaded(pob, corpus), output: 'damage' },
              ...{ measure_top: 1, wait_s: 50 },
            }),
          ),
        );

      // The engine of this file has answered other questions, the second one is new.
      const first = await ask(withShared);
      const second = await ask(withPob);

      expect(second).toBe(first);
      expect(first).toContain('"state":"finished"');
    },
    ENGINE_MS,
  );
});

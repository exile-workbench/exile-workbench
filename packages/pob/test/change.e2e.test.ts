// @layer e2e. S40 AC21, AC25, AC26, AC45, AC46: `change` on the real PoB, its answer and the build it stores against the corpus.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fileOf, xmlOf } from './corpus.testkit.ts';
import {
  changeAgainstCorpus,
  sharedPobs,
  toldOutputs,
  withFolder,
  withPobIn,
  wrongOutputs,
  type Answered,
} from './pob.testkit.ts';

const POB_MS = loadScaledMs(60_000);
const shared = sharedPobs();
const TWO_SETS = 'p2-made-two-sets';
const STAGES = 'p2-made-stages';

/** The main numbers of an answer, unrounded, with what they stand on. */
const NumbersSchema = z.object({
  build_id: z.string(),
  basis: z.record(z.string(), z.unknown()),
  warnings: z.array(z.string()),
  sections: z.array(z.unknown()).min(5),
});
type Numbers = z.infer<typeof NumbersSchema>;
const numbersOf = ({ data }: Answered): Numbers => NumbersSchema.parse(data);

const boss = (value: string) => [{ kind: 'config', option: 'enemyIsBoss', value }] as const;

describe('a config change', () => {
  it(
    'equals the corpus case, the two-step boss included',
    async () => {
      await shared.withPob(async (pob) => {
        for (const corpus of [TWO_SETS, 'p1-vortex']) {
          const id = await pob.made('load', { xml: fileOf(corpus) });
          const uber = { corpus, after: 'boss Uber', changes: boss('Uber') };
          const none = { corpus, after: 'boss None', changes: boss('None') };

          const atUber = await changeAgainstCorpus(pob, id, uber);
          const back = await pob.made('change', { build_id: atUber.id, changes: boss('Pinnacle') });

          expect(atUber.wrong, corpus).toEqual([]);
          expect((await changeAgainstCorpus(pob, id, none)).wrong, corpus).toEqual([]);
          const want = toldOutputs(corpus, 'boss Uber, then Pinnacle');
          expect(await wrongOutputs(pob, back, want), corpus).toEqual([]);
        }
      });
    },
    2 * POB_MS,
  );
});

describe('a stage', () => {
  it(
    'equals the corpus stage case',
    async () => {
      await shared.withPob(async (pob) => {
        const id = await pob.made('load', { xml: xmlOf(STAGES) });
        for (const title of ['Campaign', 'Endgame']) {
          const changes = [{ kind: 'stage', title }];
          const after = `stage ${title}`;
          const { wrong } = await changeAgainstCorpus(pob, id, { corpus: STAGES, after, changes });
          expect(wrong, title).toEqual([]);
        }
        const loaded = await pob.made('load', { xml: xmlOf(STAGES), stage: 'campaign' });
        const campaign = toldOutputs(STAGES, 'stage Campaign');
        expect(await wrongOutputs(pob, loaded, campaign)).toEqual([]);

        const single = { kind: 'sets', tree: 'Endgame', config: 'Campaign' };
        const after = 'the tree of Endgame, the config of Campaign';
        const sets = { corpus: STAGES, after, changes: [single] };
        expect((await changeAgainstCorpus(pob, id, sets)).wrong).toEqual([]);

        const guide = await pob.made('load', { xml: xmlOf('p1-rf-stages') });
        const cogwork = {
          ...{ corpus: 'p1-rf-stages', after: 'stage Cogwork' },
          changes: [{ kind: 'stage', title: 'Lvl 100 Cogwork Ring {10}' }],
        };
        expect((await changeAgainstCorpus(pob, guide, cogwork)).wrong).toEqual([]);
      });
    },
    2 * POB_MS,
  );
});

describe('the parent build', () => {
  it(
    'keeps its id, its bytes and its outputs',
    async () => {
      await withFolder(async (dir) => {
        await shared.withPobIn(dir, async (pob) => {
          const id = await pob.made('load', { xml: xmlOf(STAGES) });
          const stored = (): string =>
            readFileSync(join(dir, 'pob', 'builds', `${id}.json`), 'utf8');
          const before = stored();

          const made = await pob.made('change', {
            build_id: id,
            changes: [{ kind: 'stage', title: 'Endgame' }, ...boss('Uber')],
          });

          expect(made).not.toBe(id);
          expect(stored()).toBe(before);
          expect(await wrongOutputs(pob, id, toldOutputs(STAGES))).toEqual([]);
          expect(await pob.made('load', { xml: xmlOf(STAGES) })).toBe(id);
        });
      });
    },
    POB_MS,
  );
});

describe('a changed build', () => {
  it(
    'reads the same numbers from its stored XML in a fresh engine',
    async () => {
      const kinds = [
        { corpus: STAGES, changes: boss('Uber') },
        { corpus: STAGES, changes: [{ kind: 'main-skill', skill: 'Ice Shot' }] },
        { corpus: STAGES, changes: [{ kind: 'flask', slot: 'Charm 1', on: false }] },
        { corpus: STAGES, changes: [{ kind: 'stage', title: 'Campaign' }] },
        { corpus: STAGES, changes: [{ kind: 'sets', items: 'Endgame' }] },
        { corpus: 'p1-vortex', changes: boss('Uber') },
        { corpus: 'p1-vortex', changes: [{ kind: 'main-skill', skill: 'Cold Snap' }] },
        { corpus: 'p1-vortex', changes: [{ kind: 'flask', slot: 'Flask 3', on: false }] },
        { corpus: 'p1-rf-stages', changes: [{ kind: 'stage', title: 'Lvl 61-80 {4}' }] },
        { corpus: 'p1-toxic-rain', changes: [{ kind: 'sets', tree: '#1' }] },
      ] as const;
      await withFolder(async (dir) => {
        const answers = await shared.withPobIn(dir, async (pob) => {
          const made: Numbers[] = [];
          const parents = new Map<string, string>();
          for (const { corpus, changes } of kinds) {
            const parent = parents.get(corpus) ?? (await pob.made('load', { xml: fileOf(corpus) }));
            parents.set(corpus, parent);
            made.push(numbersOf(await pob.answered('change', { build_id: parent, changes })));
          }
          return made;
        });
        const again = await withPobIn(dir, async (pob) => {
          const read: Numbers[] = [];
          for (const { build_id: id } of answers) {
            read.push(numbersOf(await pob.answered('stats', { build_id: id })));
          }
          return read;
        });

        expect(new Set(answers.map(({ build_id: id }) => id)).size).toBe(kinds.length);
        expect(again).toEqual(answers);
      });
    },
    2 * POB_MS,
  );
});

describe('the main skill', () => {
  it(
    'equals the corpus case, a later skill of a group included',
    async () => {
      await shared.withPob(async (pob) => {
        const cases = [
          { corpus: TWO_SETS, skill: 'whirling slash', after: 'Whirling Slash on weapon set 2' },
          { corpus: STAGES, skill: 'Ice Shot', after: 'Ice Shot, second of its group' },
          { corpus: 'p1-vortex', skill: 'Storm Brand', after: 'Storm Brand' },
        ];
        for (const { corpus, skill, after } of cases) {
          const id = await pob.made('load', { xml: fileOf(corpus) });
          const asked = {
            ...{ corpus, after: `main skill ${after}` },
            changes: [{ kind: 'main-skill', skill }],
          };
          const { id: made, wrong } = await changeAgainstCorpus(pob, id, asked);
          expect(wrong, corpus).toEqual([]);
          const { text } = await pob.answered('stats', { build_id: made });
          expect(text.toLowerCase(), corpus).toContain(`\nmain skill: ${skill.toLowerCase()}`);
        }
      });
    },
    2 * POB_MS,
  );
});

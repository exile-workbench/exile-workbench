// @layer e2e. S43 R33 to R38, AC25, AC31, AC32, AC68: `compare` on the real PoB, each column and each piece against the numbers of a build that was changed by hand to the same state.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { parseJson } from '@exile-workbench/contracts';
import { z } from 'zod';
import { xmlOf } from './corpus.testkit.ts';
import { changed, compared, loaded, wrongPiece } from './compare.testkit.ts';
import { sharedPobs, toldOutputs, withFolder, wrongAmong, wrongOutputs } from './pob.testkit.ts';

const POB_MS = loadScaledMs(60_000);
const shared = sharedPobs();
const TWO_SETS = 'p2-made-two-sets';
const STAGES = 'p2-made-stages';
const FLAMEBLAST = 'p2-flameblast';
const VORTEX = 'p1-vortex';

/** A stored build but for the record its first measurement writes beside the text, once. */
const StoredSchema = z.looseObject({ xml: z.string() }).transform((build) => ({
  ...build,
  measured: null,
}));
const config = (option: string, value: unknown) => ({ kind: 'config', option, value }) as const;
const flask = (slot: string, on: 'on' | 'off') => ({ kind: 'flask', slot, on: on === 'on' });

/** The config and the enemy of the two builds. The boss moves the level PoB assumes, so the level stands behind it. */
const GROUND = {
  [TWO_SETS]: [
    config('enemyIsBoss', 'Pinnacle'),
    config('enemyLevel', 82),
    config('conditionEnemyShocked', false),
    config('buffOnslaught', false),
  ],
  [STAGES]: [
    config('enemyIsBoss', 'Boss'),
    config('enemyLevel', 70),
    config('conditionEnemyShocked', true),
    config('buffOnslaught', true),
  ],
} as const;

describe('another config', () => {
  it(
    "both are measured on the first one's, the differences apart",
    async () => {
      await shared.withPob(async (pob) => {
        const [first, other] = [await loaded(pob, TWO_SETS), await loaded(pob, STAGES)];
        const without = [flask('Charm 1', 'off'), flask('Flask 1', 'off')];
        const onMine = await changed(pob, other, [...GROUND[TWO_SETS], ...without]);

        const told = await compared(pob, [first, other]);

        expect(wrongAmong(toldOutputs(TWO_SETS), told.mine)).toEqual([]);
        expect(await wrongOutputs(pob, onMine, told.theirs)).toEqual([]);
        expect(told.text).toContain(
          'THE TWO BUILDS STOOD ON DIFFERENT GROUND. Both columns stand on the config, the enemy and the flasks of yours.',
        );
        expect(told.config.real.map((each) => [each.option, each.mine, each.theirs])).toEqual([
          ['buffOnslaught', false, true],
          ['conditionEnemyShocked', false, true],
          ['enemyLevel', 82, 70],
          ['enemyIsBoss', 'Pinnacle', 'Boss'],
        ]);
        expect(told.switched.map(({ slot, on }) => [slot, on])).toEqual([
          ['Charm 1', false],
          ['Flask 1', false],
        ]);

        // The roles turned. The charm of the first build has another base than the one that is on there.
        const onTheirs = await changed(pob, first, GROUND[STAGES]);
        const turned = await compared(pob, [first, other], { pieces: 'no', basis: 'theirs' });
        expect(await wrongOutputs(pob, onTheirs, turned.mine)).toEqual([]);
        expect(wrongAmong(toldOutputs(STAGES), turned.theirs)).toEqual([]);
        expect(turned.text).toContain('the config, the enemy and the flasks of theirs.');
        expect(turned.switched).toEqual([]);
      });
    },
    2 * POB_MS,
  );
});

describe('a value hidden there and read here', () => {
  it(
    'is a real difference',
    async () => {
      await shared.withPob(async (pob) => {
        const first = await loaded(pob, TWO_SETS);
        // PoB shows this option only beside Whirling Slash, which this build has not.
        const other = await changed(pob, await loaded(pob, FLAMEBLAST), [
          config('whirlwindStages', 3),
        ]);

        const here = (await compared(pob, [first, other])).config;
        const there = (await compared(pob, [other, first])).config;

        const namesIn = (list: readonly { readonly option: string }[]): readonly string[] =>
          list.map(({ option }) => option);
        expect(here.real).toContainEqual(
          expect.objectContaining({ option: 'whirlwindStages', theirs: 3 }),
        );
        expect(namesIn(here.readByTheirs)).not.toContain('whirlwindStages');
        expect(namesIn(there.real)).not.toContain('whirlwindStages');
        expect(namesIn(there.readByTheirs)).toContain('whirlwindStages');
      });
    },
    POB_MS,
  );
});

describe('both builds', () => {
  it(
    'keep ids, bytes and outputs',
    async () => {
      await withFolder(async (dir) => {
        await shared.withPobIn(dir, async (pob) => {
          const folder = join(dir, 'pob', 'builds');
          const held = (): ReadonlyMap<string, string> =>
            new Map(
              readdirSync(folder).map((name) => [name, readFileSync(join(folder, name), 'utf8')]),
            );
          const ids = [await loaded(pob, TWO_SETS), await loaded(pob, STAGES)] as const;
          const asLoaded = held();
          await compared(pob, ids);
          const before = held();

          const { pieces, steps } = await compared(pob, ids, {});

          expect(steps).toEqual(['the two columns']);
          expect(pieces.length).toBeGreaterThan(10);
          expect(held()).toEqual(before);
          expect(new Set(before.keys())).toEqual(new Set(ids.map((id) => `${id}.json`)));
          for (const [at, corpus] of [TWO_SETS, STAGES].entries()) {
            const id = ids[at] ?? '';
            const [first, stored] = [asLoaded, before].map((files) =>
              parseJson(files.get(`${id}.json`) ?? '', StoredSchema, 'Build'),
            );
            expect(stored).toMatchObject({ ok: true, value: { id, xml: xmlOf(corpus) } });
            expect(stored).toEqual(first);
            expect(await wrongOutputs(pob, id, toldOutputs(corpus)), corpus).toEqual([]);
          }

          // Their skill runs in both weapon sets and yours holds a spear in the second: that alone is refused.
          const reasonOf = (start: string): string | null | undefined => {
            const found = pieces.find(({ name }) => name.startsWith(start));
            return found?.reason === null ? null : found?.reason.message;
          };
          expect(reasonOf('Lightning Arrow as they have it')).toBeNull();
          expect(reasonOf('Lightning Arrow in the weapon sets')).toContain('off the weapon set 2');
        });
      });
    },
    2 * POB_MS,
  );
});

describe('two flasks there, one here', () => {
  it(
    'the other build is measured with one',
    async () => {
      await shared.withPob(async (pob) => {
        const all = await loaded(pob, VORTEX);
        const off = (...slots: readonly number[]) =>
          slots.map((slot) => flask(`Flask ${String(slot)}`, 'off'));
        const one = await changed(pob, all, off(1, 2, 3, 5));
        const two = await changed(pob, all, off(1, 3, 5));

        const told = await compared(pob, [one, two]);

        expect(told.switched).toEqual([
          { slot: 'Flask 2', name: "Chemist's Granite Flask of Heat", on: false },
        ]);
        expect(told.text).toContain("Chemist's Granite Flask of Heat (Flask 2) turned off");
        expect(await wrongOutputs(pob, one, told.theirs)).toEqual([]);
        // The flask it turned off is worth something, so leaving it on would be seen.
        expect(await wrongOutputs(pob, two, told.theirs)).not.toEqual([]);
      });
    },
    POB_MS,
  );
});

const KINDS = [
  {
    ...{ kind: 'tree', corpus: TWO_SETS, piece: 'The whole tree: ' },
    change: { kind: 'passive', remove: 'Flow State' },
  },
  {
    ...{ kind: 'weapon-sets', corpus: TWO_SETS, piece: 'Herald of Thunder in the weapon sets ' },
    change: { kind: 'weapon-sets', skill: '#3.1', sets: [2] },
  },
  {
    ...{ kind: 'skill-choices', corpus: FLAMEBLAST, piece: 'Flameblast as they have it: ' },
    change: { kind: 'skill-choices', skill: '#1.1', stages: 2 },
  },
] as const;

describe('a piece', () => {
  it.each(KINDS)(
    'that is all the difference gives the whole numbers of the other build: $kind',
    async ({ corpus, change, piece }) => {
      await shared.withPob(async (pob) => {
        const id = await loaded(pob, corpus);
        const other = await changed(pob, id, [change]);

        const { pieces } = await compared(pob, [id, other], {});

        expect(pieces.map(({ name, reason }) => [name.startsWith(piece), reason])).toEqual([
          [true, null],
        ]);
        expect(await wrongPiece(pob, { id, other, corpus }, pieces[0])).toEqual([]);
      });
    },
    POB_MS,
  );
});

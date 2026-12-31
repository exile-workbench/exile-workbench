// @layer e2e. The engine's `list` makes candidates whole and `names` lists what a name can mean, on a real PoB.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { sharedEngine, xmlOf } from './corpus.testkit.ts';
import { brokenKinds, noteOf, toldOf } from './try.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const withEngine = sharedEngine();
const TWO_SETS = 'p2-made-two-sets';
const boss = (value: string) => ({ kind: 'config', option: 'enemyIsBoss', value }) as const;
const mainSkill = (group: number) => ({ kind: 'main-skill', group, skill: 1 }) as const;

describe('list', () => {
  it(
    'makes each candidate whole on the build its earlier changes left, and one load serves those that change nothing',
    async () => {
      await withEngine(
        'pob2',
        async (ask, askRaw) => {
          const xml = xmlOf(TWO_SETS);
          const emptied = { kind: 'empty', slot: 'Weapon 2' } as const;
          const plain = { name: 'plain', changes: [boss('None')] };
          await noteOf(askRaw, 'counts');
          await ask({ op: 'list', xml, ask: { candidates: [plain, plain, plain] } });
          expect(await noteOf(askRaw, 'counts')).toBe('1 loads, 0 rebuilds');

          const answer = await ask({
            op: 'list',
            xml,
            ask: {
              candidates: [
                { name: 'behind a moved group', changes: [emptied, mainSkill(2)] },
                { name: 'no such group', changes: [mainSkill(99)] },
                { name: 'alone', changes: [mainSkill(2)] },
              ],
            },
          });

          expect(answer).toEqual({
            ok: true,
            value: {
              rows: [
                {
                  name: 'behind a moved group',
                  changes: [emptied, mainSkill(3)],
                  marks: [],
                  groups: [0, 2],
                },
                {
                  name: 'no such group',
                  refused: { code: 'unknown-skill', message: 'the build has no skill group 99' },
                },
                { name: 'alone', changes: [mainSkill(2)], marks: [] },
              ],
              note: null,
            },
          });
          // The second candidate starts from a fresh load, the third from that one too: nothing was changed between them.
          expect(await noteOf(askRaw, 'counts')).toBe('2 loads, 1 rebuilds');
          const moved = await ask({ op: 'try', xml, changes: [emptied, mainSkill(3)] });
          expect(toldOf(moved).after.facts.mainSkill?.name).toBe('Whirling Slash');
        },
        [brokenKinds()],
      );
    },
    ENGINE_MS,
  );

  it(
    'sorts a list by name by name and id, and refuses one that is unknown or too long',
    async () => {
      await withEngine(
        'pob2',
        async (_, askRaw) => {
          const list = async (name: string) =>
            await askRaw({ op: 'list', xml: xmlOf(TWO_SETS), ask: { list: name } });
          const refused = (code: string, message: string) => ({
            ok: true,
            value: { refused: { code, message } },
          });

          expect(await list('bosses')).toEqual({
            ok: true,
            value: {
              rows: [
                {
                  name: 'Another',
                  refused: { code: 'unknown-skill', message: 'the build has no skill group 99' },
                },
                { name: 'No boss', changes: [boss('None')], marks: ['row 3'] },
                { name: 'No boss', changes: [boss('None')], marks: ['row 2'] },
                { name: 'Uber', changes: [boss('Uber')], marks: ['row 1'] },
              ],
              note: 'four rows',
            },
          });
          expect(await list('nothing')).toEqual(
            refused('bad-arguments', 'there is no list nothing'),
          );
          expect(await list('many')).toEqual(
            refused(
              'too-many',
              'the list many holds 1501 rows, more than 1500: narrow it with within',
            ),
          );
        },
        [brokenKinds()],
      );
    },
    ENGINE_MS,
  );
});

describe('names', () => {
  it(
    'lists the passives of the asked tree, the gems and the runes by id',
    async () => {
      const names = await withEngine('pob2', async (ask) => {
        const answer = await ask({ op: 'names', treeVersion: '0_5' });
        return answer.ok ? answer.value : { passives: [], gems: [], runes: [] };
      });

      expect(names.passives).toContainEqual({
        id: 39_884,
        name: 'Searing Heat',
        type: 'Notable',
        ascendancy: null,
      });
      expect(names.passives.filter(({ type }) => type.endsWith('Start'))).toEqual([]);
      const ids = names.passives.map(({ id }) => id);
      expect(ids).toEqual(ids.toSorted((a, b) => a - b));
      expect(names.gems).toContainEqual({
        id: 'Metadata/Items/Gems/SkillGemIceNova',
        name: 'Ice Nova',
      });
      expect(names.runes).toContainEqual({ id: 'Adept Rune', name: 'Adept Rune' });
    },
    ENGINE_MS,
  );

  it(
    'a PoE1 tree has no runes',
    async () => {
      await withEngine('pob1', async (ask) => {
        const answer = await ask({ op: 'names', treeVersion: '3_13' });

        expect(answer).toMatchObject({ ok: true, value: { runes: [] } });
        expect(answer.ok ? answer.value.passives : []).toContainEqual({
          id: 46_408,
          name: 'Fangs of the Viper',
          type: 'Notable',
          ascendancy: null,
        });
      });
    },
    ENGINE_MS,
  );
});

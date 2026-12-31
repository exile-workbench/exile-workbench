// @layer e2e. A skill an item grants, once another item that grants it too is put in the place of that one: the gems in it, their state and its weapon sets.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { ordinal } from '../src/builds/build-id.ts';
import type { Change, SkillGroup } from '../src/engine/protocol.ts';
import { measuredOf, outputDifferences, sharedEngine } from './corpus.testkit.ts';
import { empty, plain, put } from './kinds-items.testkit.ts';
import { linkOnSecondSetXml } from './squire.testkit.ts';
import { toldOf } from './try.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const onEngine = sharedEngine();

/** The groups without their places: one that PoB makes again stands at the end. */
const anyOrder = (groups: readonly SkillGroup[]): readonly string[] =>
  groups.map((group) => JSON.stringify({ ...group, position: 0 })).toSorted(ordinal);

// PoB alone shows it: it drops the group of a granted skill with its item and makes the next one bare.
describe('an item in place of one that grants the same skill', () => {
  const LINK = 'Holyflame Link';
  const crown = (...lines: readonly string[]): string => plain('Lavish Crown', ...lines);

  it(
    'keeps the gems in it, their state and the weapon set, also with another item between',
    async () => {
      await onEngine('pob2', async (ask) => {
        const xml = linkOnSecondSetXml();
        const { facts } = measuredOf(await ask({ op: 'measure', xml, changes: [] }));
        const again = (slot: string): Change =>
          put(slot, facts.items.find((item) => item.slot === slot)?.text ?? 'none is worn');
        const link = facts.skillGroups.find(({ slot }) => slot === 'Helmet');
        expect(link).toMatchObject({ skills: [LINK], weaponSets: [2] });
        expect(link?.gems.map(({ enabled }) => enabled)).toEqual([true, true, true, false]);

        for (const changes of [
          [again('Helmet')],
          [again('Body Armour')],
          [empty('Helmet'), again('Helmet')],
          [put('Helmet', crown()), again('Helmet')],
        ]) {
          const { base, after, notes } = toldOf(await ask({ op: 'try', xml, changes }));

          expect(outputDifferences(base.outputs, after.outputs)).toEqual([]);
          expect(anyOrder(after.facts.skillGroups)).toEqual(anyOrder(facts.skillGroups));
          expect(notes.assumed).toEqual([]);
        }
      });
    },
    ENGINE_MS,
  );

  it(
    'leaves its slot in a state of the build that names the skill, all of them or their switch',
    async () => {
      await onEngine('pob2', async (ask) => {
        const xml = linkOnSecondSetXml();
        const { facts } = measuredOf(await ask({ op: 'measure', xml, changes: [] }));
        const link = facts.skillGroups.find(({ slot }) => slot === 'Helmet')?.position ?? 0;
        const onFirst = { kind: 'weapon-sets', group: 'all', sets: [1] } as const;
        const off = { kind: 'skill-choices', group: link, skill: 1, on: 'off' } as const;
        const bare = put('Helmet', crown());
        const triedIn = async (state: Change, ...changes: readonly Change[]) =>
          toldOf(await ask({ op: 'try', xml, changes: [state, ...changes], stateChanges: 1 }))
            .after;

        // The same build made the other way about: the item first, then what is left of the state.
        const wanted = toldOf(await ask({ op: 'try', xml, changes: [bare, onFirst] })).after;
        const without = toldOf(await ask({ op: 'try', xml, changes: [bare] })).after;
        const moved = await triedIn(onFirst, bare);
        expect(outputDifferences(wanted.outputs, moved.outputs)).toEqual([]);
        expect(moved.facts.skillGroups.some(({ skills }) => skills.includes(LINK))).toBe(false);
        const switched = await triedIn(off, bare);
        expect(outputDifferences(without.outputs, switched.outputs)).toEqual([]);
        const empties = await triedIn(
          onFirst,
          empty('Body Armour'),
          empty('Belt'),
          empty('Helmet'),
        );
        expect(empties.facts.items.some(({ slot }) => slot === 'Helmet')).toBe(false);
      });
    },
    ENGINE_MS,
  );

  it(
    'takes the level of the new item, and names the gems it has no place for',
    async () => {
      await onEngine('pob2', async (ask) => {
        const swap = async (text: string) => {
          const changes = [put('Helmet', text)];
          const { after, notes } = toldOf(
            await ask({ op: 'try', xml: linkOnSecondSetXml(), changes }),
          );
          const group = after.facts.skillGroups.find(({ slot }) => slot === 'Helmet');
          return { group, assumed: notes.assumed };
        };
        const gone =
          'the item that was in Helmet granted Holyflame Link with Efficiency II, Fire Mastery, Rapid Casting II in it, and what is there now has no place for these gems: not counted';

        const same = await swap(crown(`Grants Skill: Level 5 ${LINK}`));
        expect(same.group?.gems.map(({ level }) => level)).toEqual([5, 1, 1, 1]);
        expect(same.assumed).toEqual([]);

        const other = await swap(crown('Grants Skill: Level 5 Discipline'));
        expect(other.group?.gems.map(({ name }) => name)).toEqual(['Discipline']);
        expect(other.assumed).toEqual([gone]);

        expect(await swap(crown())).toEqual({ group: undefined, assumed: [gone] });
      });
    },
    ENGINE_MS,
  );

  it(
    'takes the gems out where the new item grants the skill with no place for one',
    async () => {
      await onEngine('pob2', async (ask) => {
        const ring = (line: string): Change => put('Ring 1', plain('Iron Ring', line));
        const xml = linkOnSecondSetXml();
        const { facts } = measuredOf(await ask({ op: 'measure', xml, changes: [] }));
        const support: Change = {
          kind: 'gem',
          act: 'add',
          group: facts.skillGroups.length + 1,
          gem: 'Metadata/Items/Gems/SkillGemEfficiencySupportTwo',
          ...{ level: 1, quality: 0, on: 'on' },
        };
        const worn = measuredOf(
          await ask({
            ...{ op: 'measure', xml },
            changes: [ring('Grants Skill: Level 5 Despair'), support],
          }),
        );
        const inRing = (groups: readonly SkillGroup[]) =>
          groups.find(({ slot }) => slot === 'Ring 1')?.gems.map(({ name }) => name);
        expect(inRing(worn.facts.skillGroups)).toEqual(['Despair', 'Efficiency II']);

        const curse = ring('Curse Enemies with Despair on Hit');
        for (const changes of [[curse], [empty('Ring 1'), curse]]) {
          const tried = await ask({ op: 'try', xml: worn.xml, changes });

          const { after, notes } = toldOf(tried);
          expect(inRing(after.facts.skillGroups)).toEqual(['Despair']);
          expect(notes.assumed).toEqual([
            'the item that was in Ring 1 granted Despair with Efficiency II in it, and what is there now has no place for that gem: not counted',
          ]);
        }
      });
    },
    ENGINE_MS,
  );
});

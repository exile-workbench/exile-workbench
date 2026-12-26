// @layer e2e. S43 R36, R40, AC74: the two facts a comparison of builds stands on, read off a real PoB of each game.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { BuildFacts } from '../src/engine/protocol.ts';
import { measuredOf, withEngine, xmlOf, type Ask } from './corpus.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);

const factsOf = async (
  ask: Ask,
  id: string,
  changes: readonly { readonly option: string; readonly value: number }[] = [],
): Promise<BuildFacts> => {
  const asked = changes.map((change) => ({ kind: 'config', ...change }) as const);
  return measuredOf(await ask({ op: 'measure', xml: xmlOf(id), changes: asked })).facts;
};

/** What a comparison reads of one group: each skill with the id of its effect, and who grants it. */
const groupAt = ({ skillGroups }: BuildFacts, position: number) => {
  const group = skillGroups.find((each) => each.position === position);
  return {
    skills: group?.skills.map((name, at) => [name, group.effects[at]]),
    grantedBy: group?.grantedBy,
  };
};

const unpaired = ({ skillGroups }: BuildFacts): readonly number[] =>
  skillGroups.filter((g) => g.skills.length !== g.effects.length).map((g) => g.position);

describe('the facts of a build', () => {
  it(
    'hold the effect id of each active skill and the options PoB read',
    async () => {
      await withEngine('pob2', async (ask) => {
        const flameblast = await factsOf(ask, 'p2-flameblast');

        expect(unpaired(flameblast)).toEqual([]);
        // The second skill of a group is named by its own id, and so is one that an item grants.
        expect(groupAt(flameblast, 2)).toEqual({
          skills: [
            ['Fireball', 'FireballPlayer'],
            ['Fragment Self', 'TriggeredFracturedSelfPlayer'],
          ],
          grantedBy: null,
        });
        expect(groupAt(flameblast, 4)).toEqual({
          skills: [['Unleash', 'UnleashPlayer']],
          grantedBy: 'Oblivion Pole, Roaring Staff',
        });
        expect(flameblast.config.read).toContain('enemyIsBoss');

        // PoB shows the stages of Whirling Slash only to a build that has the skill.
        const twoSets = await factsOf(ask, 'p2-made-two-sets');
        expect(twoSets.config.read).toContain('whirlwindStages');
        expect(flameblast.config.read).not.toContain('whirlwindStages');

        // Set there it stands in PoB's tab in red: it is set and not read.
        const set = await factsOf(ask, 'p2-flameblast', [{ option: 'whirlwindStages', value: 3 }]);
        expect(set.config.input.get('whirlwindStages')).toBe(3);
        expect(set.config.read).toEqual(flameblast.config.read);
      });
    },
    ENGINE_MS,
  );

  it(
    'are the same two in PoE1, where an id is not always the name',
    async () => {
      await withEngine('pob1', async (ask) => {
        const summoner = await factsOf(ask, 'p1-summoner-import');
        const coc = await factsOf(ask, 'p1-cospri-coc');
        const vortex = await factsOf(ask, 'p1-vortex');

        expect([summoner, coc, vortex].map(unpaired)).toEqual([[], [], []]);
        expect(groupAt(summoner, 5).skills).toEqual([
          ['Frostbite', 'Frostbite'],
          ['Steelskin', 'QuickGuard'],
          ['Flame Dash', 'FlameDash'],
          ['Automation', 'Automation'],
        ]);
        expect(groupAt(coc, 9)).toEqual({
          skills: [["Assassin's Mark", 'AssassinsMark']],
          grantedBy: 'Dread Knuckle, Moonstone Ring',
        });
        expect(vortex.config.input.get('conditionCritRecently')).toBe(true);
        expect(vortex.config.read).not.toContain('conditionCritRecently');
        expect(vortex.config.read).toContain('ColdSnapBypassCD');
        expect(coc.config.read).not.toContain('ColdSnapBypassCD');
      });
    },
    ENGINE_MS,
  );
});

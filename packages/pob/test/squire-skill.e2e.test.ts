// @layer e2e. The Squire on a real PoB: which of his skills is measured, and his numbers and the enemy's resistances by name.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { corpusPassives, gapsIn, gem, poe2Character } from './import.testkit.ts';
import { measuredOf, outputDifferences, sharedEngine, type Ask } from './corpus.testkit.ts';
import { bellFirstXml, hisGear, HIS, squireXml, summonSquire } from './squire.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const onEngine = sharedEngine();

const measured = async (ask: Ask, xml: string) =>
  measuredOf(await ask({ op: 'measure', xml, changes: [] }));

describe('which of his skills is measured', () => {
  const WHIRLING = 'Whirling Assault';

  // Only PoB's own passes tell what each skill deals.
  it(
    'is the one with the most damage where a file names none, and the text says so from then on',
    async () => {
      const [taken, again] = await onEngine('pob2', async (ask) => {
        const xml = bellFirstXml('no main skill');
        const made = measuredOf(await ask({ op: 'measure', xml, changes: [], isFile: true }));
        return [made, await measured(ask, made.xml)] as const;
      });
      expect(taken.hisSkill).toMatchObject({
        ...{ skill: WHIRLING, others: [{ skill: 'Tempest Bell', damage: 0 }] },
      });
      expect(taken.facts.squire).toMatchObject({ skill: WHIRLING, stronger: null });
      expect(taken.outputs.get('Squire.CombinedDPS')).toBe(taken.hisSkill?.damage);
      expect(again.facts.squire?.skill).toBe(WHIRLING);
      expect(outputDifferences(taken.outputs, again.outputs)).toEqual([]);
    },
    ENGINE_MS,
  );

  it(
    'stays the one a file names, tells of the stronger one, and a change takes that one',
    async () => {
      const [kept, after] = await onEngine('pob2', async (ask) => {
        const xml = bellFirstXml('the first as main');
        const change = {
          kind: 'skill-choices',
          group: 2,
          skill: 1,
          minionSkill: WHIRLING,
        } as const;
        return [
          measuredOf(await ask({ op: 'measure', xml, changes: [], isFile: true })),
          measuredOf(await ask({ op: 'measure', xml, changes: [change] })),
        ] as const;
      });
      expect(kept.hisSkill).toBeUndefined();
      expect(kept.facts.squire?.skill).toBe('Tempest Bell');
      expect(kept.facts.squire?.stronger?.skill).toBe(WHIRLING);
      expect(after.facts.squire).toMatchObject({ skill: WHIRLING, stronger: null });
      expect(after.outputs.get('Squire.CombinedDPS')).toBe(kept.facts.squire?.stronger?.damage);
    },
    ENGINE_MS,
  );
});

// PoB keeps no output of the resistance: what is left of it after his penetration is held against PoB's own multiplier.
it(
  'gives every number of his by name, the resistance the enemy is left with included',
  async () => {
    const numbers = await onEngine('pob2', async (ask) => {
      const his = (await measured(ask, squireXml())).hisOutputs;
      return (name: string): number => Number(his?.get(`Squire.${name}`));
    });
    for (const type of ['Fire', 'Cold', 'Lightning']) {
      const left = numbers(`Enemy${type}ResistAfterPenetration`);
      expect(left, type).toBeLessThanOrEqual(numbers(`Enemy${type}Resist`));
      expect(numbers(`MainHand.${type}EffMult`), type).toBeGreaterThan(0);
    }
    expect(numbers('CombinedDPS')).toBeCloseTo(HIS['Squire.CombinedDPS'], 4);
    const withoutResistance = (type: string): number =>
      numbers(`MainHand.${type}EffMult`) /
      (1 - numbers(`Enemy${type}ResistAfterPenetration`) / 100);
    expect(withoutResistance('Fire')).toBeCloseTo(withoutResistance('Cold'), 6);
  },
  ENGINE_MS,
);

it(
  'is the one with the most damage in an import too, for GGG names none',
  async () => {
    const { made } = await onEngine('pob2', async (ask) => {
      const inHim = [gem('Tempest Bell'), ...summonSquire().socketedItems];
      const skills = [{ ...summonSquire(), socketedItems: inHim }];
      const character = { ...poe2Character(await corpusPassives(ask)), level: 96, skills };
      return gapsIn(ask, 'poe2', { ...character, squire: hisGear() });
    });
    expect(made.hisSkill?.skill).toBe('Whirling Assault');
    expect(made.outputs.get('Squire.CombinedDPS')).toBe(made.hisSkill?.damage);
  },
  ENGINE_MS,
);

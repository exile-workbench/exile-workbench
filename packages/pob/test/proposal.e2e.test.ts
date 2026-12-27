// @layer e2e. What an earlier build of a character hands on to its next import, on a real PoB over the real line store.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { PobBuild } from '../src/builds/build.ts';
import { readBuild } from '../src/builds/read-build.ts';
import { makeChange } from '../src/commands/change.ts';
import type { Call } from '../src/commands/command.ts';
import { readHeld, readNow, type Read } from '../src/commands/held-build.ts';
import { inCommonOf } from '../src/commands/in-common.ts';
import { fakePool } from '../src/commands/pool.testkit.ts';
import type { Change, Imported } from '../src/engine/protocol.ts';
import { playedLines } from '../src/lines/lines.testkit.ts';
import { propose } from '../src/lines/proposal.ts';
import { measuredOf, outputDifferences, sharedEngine, type Ask } from './corpus.testkit.ts';
import {
  corpusPassives,
  gapsIn,
  gem,
  item,
  poe1Sample,
  poe2Character,
  support,
} from './import.testkit.ts';
import { hisGear, summonSquire } from './squire.testkit.ts';
import { versionsOf } from './pob.testkit.ts';

const ENGINE_MS = loadScaledMs(90_000);
const onEngine = sharedEngine();

const valueOf = <T>(
  result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: object },
): T => {
  if (!result.ok) {
    throw new Error(JSON.stringify(result.error));
  }
  return result.value;
};

/** The real stores of a line on a disk in memory, with the real engine behind every request. */
const linesOn = (ask: Ask) => {
  const t = playedLines();
  const real = inCommonOf({
    ...t.call,
    engines: fakePool(async (request) => ask(request)),
    versions: { poe1: versionsOf('poe1'), poe2: versionsOf('poe2') },
  });
  const call: Call = { ...t.call, ...real };

  const hold = async (xml: string, source: PobBuild['source'], label: string): Promise<Read> => {
    const read = valueOf(readBuild({ kind: 'xml', text: xml }, call.versions));
    const build = await call.builds.put({ ...read, label, source, fileStamp: null });
    // By no id: a build a command names counts as chosen in its line.
    return valueOf(await readNow(build, call));
  };

  const join = async (xml: string, how: 'import' | 'file'): Promise<Read> => {
    const read = await hold(xml, { kind: how === 'import' ? 'import' : 'xml' }, `the ${how}`);
    valueOf(await t.lines.join({ ...read.build, xml, file: null }, how));
    return read;
  };

  const proposed = async (now: Read) => {
    const line = (await t.lines.lineOf(now.build.id)) ?? '';
    return valueOf(
      await propose(
        { line, now },
        { lines: t.lines, states: t.states, make: makeChange, nowMs: t.nowMs },
        call,
      ),
    );
  };
  return { call, join, proposed };
};

/** The build of an import as a player leaves it: these changes made and saved. */
const playedOn = async (ask: Ask, { xml }: Imported, changes: readonly Change[]) =>
  measuredOf(await ask({ op: 'measure', xml, changes })).xml;

/** PoB guesses Lightning Arrow as the main skill, it has the most gems. */
const character = async (ask: Ask, supportOfMain: string) => {
  const made = poe2Character(await corpusPassives(ask));
  return {
    ...made,
    equipment: [...made.equipment, item('flask', 'Lesser Life Flask', { inventoryId: 'Flask' })],
    skills: [
      gem('Lightning Arrow', [support('Pierce I'), support('Rage I')]),
      gem('Herald of Thunder'),
      gem('Incinerate', [support(supportOfMain)]),
    ],
  };
};

const PLAYED: readonly Change[] = [
  { kind: 'main-skill', group: 3, skill: 1 },
  { kind: 'skill-choices', group: 3, skill: 1, part: 'Ignited Ground' },
  { kind: 'weapon-sets', group: 3, sets: [2] },
  { kind: 'flask', slot: 'Flask 1', on: 'on' },
  { kind: 'config', option: 'enemyIsBoss', value: 'Uber' },
  { kind: 'custom-mods', act: 'set', title: 'mine', text: '10% increased maximum Life', on: 'on' },
] as const;

const secondOf = ({ build }: { readonly build: Read | null }): Read => {
  if (build === null) {
    throw new Error('no second build was made');
  }
  return build;
};

describe('an import with an earlier state', () => {
  it(
    'answers two ids, the bare one with its own numbers',
    async () => {
      await onEngine('pob2', async (ask) => {
        const { call, join, proposed } = linesOn(ask);
        const { made } = await gapsIn(ask, 'poe2', await character(ask, 'Pierce I'));

        const alone = await proposed(await join(made.xml, 'import'));
        expect(alone.build).toBeNull();
        expect(alone.rows[0]).toMatch(/^No earlier state: /u);

        const earlier = await join(await playedOn(ask, made, PLAYED), 'file');
        const now = await join(made.xml, 'import');
        const proposal = await proposed(now);
        const second = secondOf(proposal);

        expect(second.build.id).not.toBe(now.build.id);
        expect(proposal.rows[0]).toContain(
          `Two builds: ${now.build.id} is the character as it came, ${second.build.id} is a proposal`,
        );
        expect(proposal.rows[0]).toContain(earlier.build.id);
        const bare = valueOf(await readHeld(now.build.id, call));
        expect(outputDifferences(made.outputs, bare.measured.outputs)).toEqual([]);
        // The same gear and the whole earlier state: PoB counts what it counted of the earlier build.
        expect(outputDifferences(earlier.measured.outputs, second.measured.outputs)).toEqual([]);
        expect(outputDifferences(made.outputs, second.measured.outputs)).not.toEqual([]);
      });
    },
    ENGINE_MS,
  );
});

describe('one support changed', () => {
  it(
    'the main skill, weapon set and part are still carried',
    async () => {
      await onEngine('pob2', async (ask) => {
        const { join, proposed } = linesOn(ask);
        const before = await gapsIn(ask, 'poe2', await character(ask, 'Pierce I'));
        await join(await playedOn(ask, before.made, PLAYED), 'file');
        const after = await gapsIn(ask, 'poe2', await character(ask, 'Unleash'));
        const now = await join(after.made.xml, 'import');
        expect(now.measured.facts.mainSkill?.name).toBe('Lightning Arrow');

        const { facts } = secondOf(await proposed(now)).measured;
        expect(facts.mainSkill).toMatchObject({ name: 'Incinerate', part: 'Ignited Ground' });
        const group = facts.skillGroups.find(({ position }) => position === facts.mainSkill?.group);
        expect(group?.weaponSets).toEqual([2]);
        expect(group?.gems.map(({ name }) => name)).toEqual(['Incinerate', 'Unleash']);
        expect(facts.flasks.find(({ slot }) => slot === 'Flask 1')?.on).toBe(true);
        expect(facts.config.input.get('enemyIsBoss')).toBe('Uber');
        expect(facts.config.customMods.map(({ title }) => title)).toContain('mine');
      });
    },
    ENGINE_MS,
  );
});

describe('every skill on one weapon set', () => {
  // The seam is what PoB moves for `all`: no fake knows where a skill can run.
  it(
    'is carried whole: a new skill of the character goes there too, and the config with it',
    async () => {
      await onEngine('pob2', async (ask) => {
        const { join, proposed } = linesOn(ask);
        const his = await character(ask, 'Pierce I');
        const before = await gapsIn(ask, 'poe2', his);
        const state: readonly Change[] = [
          { kind: 'config', option: 'enemyIsBoss', value: 'Uber' },
          { kind: 'weapon-sets', group: 'all', sets: [2] },
        ];
        await join(await playedOn(ask, before.made, state), 'file');
        const skills = [...his.skills, gem('Spark')];
        const after = await gapsIn(ask, 'poe2', { ...his, skills });
        const setsOf = ({ measured: { facts } }: Read) =>
          facts.skillGroups
            .filter(({ skills: [name = ''] }) => ['Incinerate', 'Spark'].includes(name))
            .map(({ weaponSets }) => weaponSets);
        const now = await join(after.made.xml, 'import');
        expect(setsOf(now)).toEqual([
          [1, 2],
          [1, 2],
        ]);

        const proposal = await proposed(now);
        const second = secondOf(proposal);
        expect(setsOf(second)).toEqual([[2], [2]]);
        expect(second.measured.facts.config.input.get('enemyIsBoss')).toBe('Uber');
        expect(proposal.rows.join('\n')).toMatch(/- measured with: on weapon set 2 now: .*Spark/u);
      });
    },
    ENGINE_MS,
  );
});

describe('the skill of the Squire', () => {
  // The seam is his list of skills, which PoB makes and holds the chosen one in by its place.
  it(
    'goes over with a gem in him switched off before it, which moves it to another place',
    async () => {
      await onEngine('pob2', async (ask) => {
        const { join, proposed } = linesOn(ask);
        // The chosen one in the middle: a place past the end is read as the last.
        const inHim = ['Tempest Bell', 'Ice Strike', 'Whirling Assault'].map((name) => gem(name));
        const skills = [{ ...summonSquire(), socketedItems: inHim }];
        const his = { ...poe2Character(await corpusPassives(ask)), level: 96, skills };
        const { made } = await gapsIn(ask, 'poe2', { ...his, squire: hisGear() });
        const bell = {
          gem: 'Metadata/Items/Gems/SkillGemTempestBell',
          place: 2,
          on: 'off',
        } as const;
        const ofSquire = { kind: 'skill-choices', group: 1, skill: 1 } as const;
        const state: readonly Change[] = [
          { ...ofSquire, gem: bell },
          { ...ofSquire, minionSkill: 'Ice Strike' },
        ];
        await join(await playedOn(ask, made, state), 'file');
        const now = await join(made.xml, 'import');
        expect(now.measured.facts.squire?.skill).toBe('Whirling Assault');

        const proposal = await proposed(now);
        expect(proposal.rows.at(-1)).toMatch(/^Nothing of the parts asked of .* stayed behind$/u);
        const { facts } = secondOf(proposal).measured;
        expect(facts.squire?.skill).toBe('Ice Strike');
        expect(proposal.hasHisSkill).toBe(true);
      });
    },
    ENGINE_MS,
  );
});

describe('a PoE1 character again', () => {
  it(
    'keeps bandit and pantheon, with no earlier state they are named',
    async () => {
      const own = [
        ['bandit', 'Alira'],
        ['pantheonMajorGod', 'TheBrineKing'],
        ['pantheonMinorGod', 'Garukhan'],
      ] as const;
      await onEngine('pob1', async (ask) => {
        const { join, proposed } = linesOn(ask);
        const sample = poe1Sample().character;
        // The site's answer names none of them, PoB's sample is of GGG's own API.
        const left = ['bandit_choice', 'pantheon_major', 'pantheon_minor'];
        const passives = Object.fromEntries(
          Object.entries(sample.passives).filter(([name]) => !left.includes(name)),
        );
        const { made } = await gapsIn(ask, 'poe1', { ...sample, passives });

        const alone = await proposed(await join(made.xml, 'import'));
        expect(alone.build).toBeNull();
        expect(alone.rows.join('\n')).toContain('Bandit, major and minor pantheon are not known');

        const changes = own.map(([option, value]) => ({ kind: 'config', option, value }) as const);
        await join(await playedOn(ask, made, changes), 'file');
        const now = await join(made.xml, 'import');
        const { input } = secondOf(await proposed(now)).measured.facts.config;
        expect(own.map(([option]) => [option, input.get(option)])).toEqual(own);
        expect(now.measured.facts.config.input.get('bandit')).not.toBe('Alira');
      });
    },
    ENGINE_MS,
  );
});

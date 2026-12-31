// @layer e2e. Modifiers of real waystones on a real PoB: signs and rough sizes, and that every row of the table that sets something can move a figure.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { buildOf } from '../src/answers/answers.testkit.ts';
import type { PobBuild } from '../src/builds/build.ts';
import { buildId as idOfXml } from '../src/builds/build-id.ts';
import type { Change } from '../src/engine/protocol.ts';
import { createChains } from '../src/files/chains.ts';
import {
  measureWaystone,
  type MeasuredWaystone,
  type WaystoneDeps,
} from '../src/waystone/measure-waystone.ts';
import { statesOf } from '../src/waystone/states.ts';
import { treatmentOf, wordings } from '../src/waystone/table.ts';
import { waystoneDeps } from '../src/waystone/waystone.testkit.ts';
import { measuredOf, sharedEngine, xmlOf, type Ask } from './corpus.testkit.ts';

const ENGINE_MS = loadScaledMs(90_000);
const onEngine = sharedEngine();

/** An engine takes one request at a time, as the pool sees to. */
const oneAtATime = (build: PobBuild, ask: Ask): WaystoneDeps => {
  const { inTurn } = createChains();
  return waystoneDeps([build], async (request) => inTurn('engine', async () => ask(request)));
};

const measureOn = async (
  ask: Ask,
  xml: string,
  lines: readonly string[],
): Promise<MeasuredWaystone> => {
  const build = buildOf('poe2', { id: idOfXml(xml), xml });
  const deps = oneAtATime(build, ask);
  const answer = await measureWaystone(deps, { buildId: build.id, lines });
  if (!answer.ok) {
    throw new Error(answer.error);
  }
  return answer.value;
};

const between = (low: number, high: number): unknown =>
  expect.toSatisfy(
    (value: unknown) => typeof value === 'number' && value > low && value < high,
    `between ${String(low)} and ${String(high)}`,
  );

const LOSES_NOTHING = { hitsLostPct: 0, damageLostPct: 0, recoveryLostPct: 0 } as const;

describe('a waystone on p2-flameblast, a build immune to chaos damage', () => {
  it(
    'gives each of eight copied lines its loss, and never calls an unknown one safe',
    async () => {
      await onEngine('pob2', async (ask) => {
        const lines = [
          '-10(-12--9)% maximum Player Resistances',
          '24(20-26)% increased Monster Damage',
          'Monsters deal 24(20-26)% of Damage as Extra Cold',
          'Monsters deal 24(20-26)% of Damage as Extra Chaos',
          'Area has patches of Shocked Ground — Unscalable Value',
          '+40% Monster Elemental Resistances',
          'Players are periodically Cursed with Temporal Chains',
          'Monsters juggle 40% purple bananas',
        ];
        const value = await measureOn(ask, xmlOf('p2-flameblast'), lines);
        const lost = (over: object) => ({ kind: 'measured', ...LOSES_NOTHING, ...over });

        const verdicts = [
          lost({ hitsLostPct: between(5, 15) }),
          lost({ hitsLostPct: between(15, 24) }),
          lost({ hitsLostPct: between(8, 20) }),
          { kind: 'no-effect' },
          // PoB's option alone is 15 %, a shock of 20 % takes a sixth.
          lost({ hitsLostPct: between(16.4, 17) }),
          lost({ damageLostPct: between(10, 35) }),
          // PoB shows this skill by one use, so its slower cast is seen and has no figure.
          { kind: 'not-measured' },
          { kind: 'not-measured' },
        ];
        expect(value.modifiers).toEqual(
          verdicts.map((verdict, at) => ({ line: lines[at], ...verdict })),
        );
        // One state: more than the worst line, less than the sum of all.
        expect(value.whole).toEqual({
          hitsLostPct: between(30, 60),
          damageLostPct: between(10, 35),
          unmeasured: 2,
          // It holds a curse.
          atLeast: true,
        });
      });
    },
    ENGINE_MS,
  );
});

describe('a map with one line twice', () => {
  it(
    'costs more than the line once, and a second patch of shocked ground costs nothing',
    async () => {
      await onEngine('pob2', async (ask) => {
        const wholeOf = async (...lines: readonly string[]): Promise<number> =>
          (await measureOn(ask, xmlOf('p2-flameblast'), lines)).whole.hitsLostPct;
        const [damage, shock] = [
          '20% increased Monster Damage',
          'Area has patches of Shocked Ground',
        ];

        expect(await wholeOf(damage, damage)).toBeGreaterThan((await wholeOf(damage)) + 5);
        expect(await wholeOf(shock, shock)).toBe(await wholeOf(shock));
      });
    },
    ENGINE_MS,
  );
});

describe('a line of the table PoB does not read', () => {
  it(
    'is not measured by the word of the engine, and one that is read and moves nothing has no effect',
    async () => {
      await onEngine('pob2', async (ask) => {
        const xml = xmlOf('p2-flameblast');
        const base = measuredOf(await ask({ op: 'measure', xml, changes: [] }));
        const setting = (text: string) =>
          ({ line: text, text, kind: 'sets', effects: [{ kind: 'line', text }] }) as const;
        const modifiers = [
          setting('Monsters juggle 40% purple bananas'),
          // This build has no curse of its own.
          setting('50% less effect of your curses'),
        ];
        const build = buildOf('poe2', { xml });
        const states = await statesOf(oneAtATime(build, ask), build, {
          ...{ base, modifiers, alone: modifiers },
        });

        expect(states).toEqual({
          ok: true,
          value: {
            verdicts: [{ kind: 'not-measured' }, { kind: 'no-effect' }],
            whole: LOSES_NOTHING,
          },
        });
      });
    },
    ENGINE_MS,
  );
});

const block = (text: string): Change => ({
  ...{ kind: 'custom-mods', act: 'set', title: 'What the character lacks', text, on: 'on' },
});

/** p2-made-two-sets with a curse, regeneration and resistances just over their caps: nothing on a waystone passes it by. A curse of a low level does not apply to the enemy, so no line about curses would move anything. */
const OPEN_TO_ALL: readonly Change[] = [
  {
    kind: 'skill-group',
    gems: [
      { gem: 'Metadata/Items/Gems/SkillGemElementalWeakness', level: 20, quality: 0, on: 'on' },
    ],
  },
  block(
    'Regenerate 100 Life per second\n+100% to all elemental resistances\n+75% to chaos resistance',
  ),
] as const;

describe('every row of the table that sets something', () => {
  it(
    'is read by PoB and moves a figure of a build that is open to it',
    async () => {
      await onEngine('pob2', async (ask) => {
        const xml = xmlOf('p2-made-two-sets');
        const open = measuredOf(await ask({ op: 'measure', xml, changes: OPEN_TO_ALL }));
        const lines = wordings()
          .filter((wording) => treatmentOf(wording)?.kind === 'sets')
          .map((wording) =>
            wording.replace('for # out of every #', 'for 3 out of every 10').replace('#', '30'),
          );
        const value = await measureOn(ask, open.xml, lines);

        expect(
          value.modifiers.filter(({ kind }) => kind !== 'measured').map(({ line }) => line),
        ).toEqual([]);
        expect(value.modifiers.length).toBeGreaterThan(20);
      });
    },
    ENGINE_MS,
  );
});

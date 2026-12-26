// @layer e2e. S40 R31, AC64: the daemon's own import on a real PoB: a character of another day in the place of the older one, on the main skill and the config he saved, on PoB's own choice once he has that skill no more.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { AgentCharacterPoe2AnswerSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { bench } from '../src/commands/commands.testkit.ts';
import { fakePool } from '../src/commands/pool.testkit.ts';
import { fakeDoors } from '../src/doors/doors.testkit.ts';
import { measuredOf, sharedEngine, type Ask } from './corpus.testkit.ts';
import { corpusPassives, gem, poe2Character, support, type GemJson } from './import.testkit.ts';

const ENGINE_MS = loadScaledMs(90_000);
const onEngine = sharedEngine();
const NAME = 'SomebodysName';

const MAIN = gem('Lightning Arrow', [support('Pierce I'), support('Rage I')]);
const CHOSEN = gem('Incinerate', [support('Pierce I')]);

const answerOf = (character: object) =>
  AgentCharacterPoe2AnswerSchema.parse({
    ...{ ok: true, game: 'poe2', account: 'a', cached: false, ageMinutes: 0 },
    fetchedAt: '2026-12-24T08:00:00.000Z',
    character: { name: NAME, league: 'Standard', class: 'x', level: 71 },
    ...{ items: [], passives: {}, body: { character } },
  });

const rigOn = async (ask: Ask, days: readonly { level: number; skills: readonly GemJson[] }[]) => {
  const made = poe2Character(await corpusPassives(ask));
  const answers = days.map((day) => answerOf({ ...made, ...day, name: NAME }));
  const { deps, pob } = bench({
    doors: fakeDoors({ character: answers }).port,
    engines: fakePool(async (request) => ask(request)),
  });
  const { signal } = new AbortController();
  const atOnce = async (): Promise<void> => Promise.resolve();
  const refresh = async (): Promise<void> => {
    const done = await pob.refreshCharacter({ name: NAME, idle: atOnce }, signal);
    if (!done.ok) {
      throw new Error(done.error.message);
    }
    await done.value.dropOlder();
  };
  const autos = async () => (await deps.builds.list()).filter(({ auto }) => auto === true);
  return { deps, refresh, autos, load: async (xml: string) => pob.run('load', { xml }, signal) };
};

describe("the daemon's own import on a real Path of Building", () => {
  it(
    'follows the character from day to day, and never pushes out what he saved',
    async () => {
      await onEngine('pob2', async (ask) => {
        const t = await rigOn(ask, [
          { level: 65, skills: [MAIN, CHOSEN] },
          { level: 71, skills: [MAIN, CHOSEN] },
          { level: 72, skills: [MAIN] },
        ]);
        await t.refresh();
        const [first] = await t.autos();
        expect(first?.label).toMatch(/^level 65 .*, Lightning Arrow$/u);

        // What he saves of it is his choice of the main skill and the enemy.
        const xml = (await t.deps.builds.get(first?.id ?? ''))?.xml ?? '';
        const changes = [
          { kind: 'main-skill', group: 2, skill: 1 },
          { kind: 'config', option: 'enemyIsBoss', value: 'Uber' },
          {
            kind: 'custom-mods',
            act: 'set',
            title: 'what if',
            on: 'on',
            text: '+50% to maximum Fire Resistance',
          },
        ] as const;
        const saved = measuredOf(await ask({ op: 'measure', xml, changes })).xml;
        const line = await t.load(saved);
        expect(line.ok).toBe(true);
        await t.deps.lines.join(
          { id: 'b000000000000', game: 'poe2', label: 'his file', xml: saved, file: null },
          'file',
        );

        await t.refresh();
        const [carried, bare, ...older] = await t.autos();
        expect(older).toEqual([]);
        expect(bare?.label).toMatch(/^level 71 .*, Lightning Arrow$/u);
        expect(carried?.label).toMatch(/^level 71 .*, Incinerate/u);
        const text = (await t.deps.builds.get(carried?.id ?? ''))?.xml ?? '';
        expect(text).toMatch(/name="enemyIsBoss"[^>]*Uber|Uber[^>]*name="enemyIsBoss"/u);

        expect(saved).toContain('to maximum Fire Resistance');
        expect(text).not.toContain('to maximum Fire Resistance');

        await t.refresh();
        const last = await t.autos();
        expect(last.every(({ label }) => /^level 72 .*, Lightning Arrow/u.test(label))).toBe(true);
        const held = await t.deps.builds.list();
        expect(held.filter(({ auto }) => auto !== true)).toHaveLength(1);
        expect(JSON.stringify(held)).not.toContain(NAME);
      });
    },
    ENGINE_MS,
  );
});

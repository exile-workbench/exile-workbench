// @layer module. S40 R31, S48 R38, AC64, AC66: an ask for the dangers through the registered module: the import begun beside it, over once it is held, and the older one let go once nothing measures on it.
import { importing, NAME, ofCharacter } from '@exile-workbench/pob/testing-import';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { doorsWith, listedAs, pobRigs } from './pob.testkit.ts';
import { build, buildsOf, dangersOf, IMPORT, lossOf, settled, PIN } from './waystone.testkit.ts';
import type { MeasureWaystone } from './waystone.ts';

describe('an ask for the dangers of an old build', () => {
  const { start, stopAll } = pobRigs();
  afterEach(stopAll);

  it('is answered on the held build at once, and the character he plays is imported beside it', async () => {
    const list = Promise.withResolvers<undefined>();
    const rig = await start({
      waystone: {
        builds: buildsOf(build('b1', IMPORT, 3)),
        measure: async () => Promise.resolve(lossOf(1)),
        pin: PIN,
      },
      agentDoors: doorsWith({
        characters: async () => {
          await list.promise;
          return { ok: true, answer: listedAs('HisName') };
        },
      }),
    });

    const shown = await settled(async () => dangersOf(rig));
    expect(shown).toMatchObject({ status: 'ok', build: { level: 92, refresh: 'running' } });
    expect(rig.seen.refreshed).toEqual([]);

    list.resolve(undefined);
    await vi.waitFor(async () => {
      const answer = await dangersOf(rig);
      expect(answer.status === 'ok' && answer.build).not.toHaveProperty('refresh');
    });
    expect(rig.seen.refreshed).toEqual(['HisName']);
    expect(rig.logged.join('')).toContain('pob.character-refresh');
    expect(rig.logged.join('')).not.toContain('HisName');
  });

  it('S48 R38: asks for the character he plays while Path of Building is on alone', async () => {
    const [on, off] = [await start(), await start({ off: 'no checkout' })];
    expect([on.provides?.followsPlayed, off.provides?.followsPlayed]).toEqual([true, undefined]);
  });

  it('has its import over once it is held, whatever measures on it, and the older one let go once nothing does on that', async () => {
    const t = importing();
    t.answer();
    const ofLevel = (level: number): string =>
      ofCharacter(`level ${String(level)}`).replace('<Build ', `<Build level="${String(level)}" `);
    t.becomes(ofLevel(65));
    const { signal } = new AbortController();
    await t.pob.refreshCharacter({ name: NAME, idle: async () => Promise.resolve() }, signal);
    const [old] = await t.deps.builds.list();
    const idsNow = async (): Promise<readonly string[]> =>
      (await t.deps.builds.list()).map(({ id }) => id);
    t.becomes(ofLevel(71));
    const onOld = Promise.withResolvers<undefined>();
    const onNew = Promise.withResolvers<undefined>();
    const measure = vi.fn<MeasureWaystone>(async ({ buildId }) => {
      await (buildId === old?.id ? onOld : onNew).promise;
      return lossOf(1);
    });
    const rig = await start({
      real: t.pob,
      waystone: { builds: t.deps.builds, measure, pin: PIN },
      agentDoors: doorsWith({
        characters: async () => Promise.resolve({ ok: true, answer: listedAs(NAME) }),
      }),
    });

    await dangersOf(rig);
    await vi.waitFor(async () => {
      await dangersOf(rig);
      expect(measure.mock.calls.some(([{ buildId }]) => buildId !== old?.id)).toBe(true);
    });
    await vi.waitFor(() => {
      expect(rig.logged.join('')).toContain('"outcome":"imported"');
    });
    expect(await idsNow()).toContain(old?.id);

    onOld.resolve(undefined);
    await vi.waitFor(async () => {
      expect(await idsNow()).toHaveLength(1);
    });
    expect(await idsNow()).not.toContain(old?.id);
    onNew.resolve(undefined);
  });
});

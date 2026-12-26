// @layer module. S48 R39 / AC41: ctx.buildSite never throws: what stands for the door when it is absent, throws, or the plugin failed or is switched off. The sites themselves: modules/agent/build-doors.module.test.ts.
import { describe, expect, it } from 'vitest';
import type { LinkDoor } from './plugin-context-build-site.ts';
import { world } from './plugin-context.testing.ts';

const LINK = 'https://pobb.in/abc';
const OFF = { ok: false, code: 'off' } as const;

describe('R39: a build link (AC41)', () => {
  it('is off with its reason when no door is there, when the door throws and when the plugin failed', async () => {
    expect(await world().issued.ctx.buildSite?.(LINK)).toMatchObject(OFF);

    const { issued, named } = world({
      buildSite: () => async () => Promise.reject(new Error('door boom')),
    });
    expect(await issued.ctx.buildSite?.(LINK)).toMatchObject(OFF);
    expect(named('plugin.build-site-failed').map((l) => l['plugin'])).toEqual(['acme']);

    issued.ctx.status.fail(new Error('own fault'));
    expect(await issued.ctx.buildSite?.(LINK)).toEqual({
      ...OFF,
      message: 'the plugin failed or is off',
    });
  });

  it('refuses what is no text and asks nobody', async () => {
    const asked: string[] = [];
    const door: LinkDoor = async ({ link }) => {
      asked.push(link);
      return Promise.resolve({ ...OFF, message: 'played' });
    };
    const { buildSite } = world({ buildSite: () => door }).issued.ctx;
    const odd: unknown = await Reflect.apply(buildSite ?? (() => 'absent'), undefined, [{}]);
    expect(odd).toMatchObject({ ok: false, code: 'link-unknown' });
    expect(asked).toEqual([]);
  });

  it('is withdrawn by the switch-off, and refused after it', async () => {
    const signals: AbortSignal[] = [];
    const door: LinkDoor = async (_, signal) => {
      signals.push(signal);
      return new Promise((resolve) => {
        signal.addEventListener('abort', () => {
          resolve({ ...OFF, message: 'played' });
        });
      });
    };
    const { issued } = world({ buildSite: () => door });
    issued.endWindow();
    const waiting = issued.ctx.buildSite?.(LINK);
    issued.switchOff();

    expect(await waiting).toEqual({ ...OFF, message: 'played' });
    expect(await issued.ctx.buildSite?.(LINK)).toEqual({
      ...OFF,
      message: 'plugin context closed',
    });
    expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
  });

  it('lets two links of a plugin wait, refuses a third, and takes one again once one was answered', async () => {
    const answers: (() => void)[] = [];
    const door: LinkDoor = async () =>
      new Promise((resolve) => {
        answers.push(() => {
          resolve({ ...OFF, message: 'played' });
        });
      });
    const { buildSite } = world({ buildSite: () => door }).issued.ctx;
    const first = buildSite?.(LINK);
    const second = buildSite?.(LINK);
    const third = await Promise.race([buildSite?.(LINK), Promise.resolve('waits')]);
    expect(third).toMatchObject({ ok: false, code: 'site-wait', retryAfterS: 60 });
    expect(answers).toHaveLength(2);

    answers[0]?.();
    await first;
    const fourth = buildSite?.(LINK);
    expect(answers).toHaveLength(3);
    for (const answer of answers) {
      answer();
    }
    expect([await second, await fourth]).toMatchObject([OFF, OFF]);
  });
});

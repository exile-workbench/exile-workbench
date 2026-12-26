// @layer module. S48 R29, R35, R45 / AC26, AC40, AC49: ctx.build, ctx.characters and ctx.uniquePrices stay callable after the register window and in a job tick, and never throws into the plugin.
import { describe, expect, it } from 'vitest';
import { tickJob, world } from './plugin-context.testing.ts';

const BUILD = { class: 'Lich', mainSkill: null, level: 40, loadedAtMs: 5 } as const;

describe('R29: the loaded build (AC26)', () => {
  it('answers after the register window and inside a job tick, null for a game with none', async () => {
    const { issued, defined } = world({ build: (game) => (game === 'poe2' ? BUILD : null) });
    const seen: unknown[] = [];
    expect(() =>
      issued.ctx.jobs.define(
        tickJob(async () => {
          seen.push(issued.ctx.build?.('poe2'));
          return Promise.resolve('unchanged');
        }),
      ),
    ).toThrow('recorded');
    issued.endWindow();

    const [job] = defined;
    if (job?.kind !== 'child') {
      await job?.tick(new AbortController().signal, 'schedule');
    }
    expect(seen).toEqual([BUILD]);
    expect([issued.ctx.build?.('poe2'), issued.ctx.build?.('poe1')]).toEqual([BUILD, null]);
  });

  it('answers null and throws nothing for an unknown game, a read that throws and a plugin switched off', () => {
    const asked: string[] = [];
    const { issued, named } = world({
      build: (game) => {
        asked.push(game);
        if (game === 'poe1') {
          throw new Error('read boom');
        }
        return BUILD;
      },
    });
    const { build } = issued.ctx;
    const odd: unknown = Reflect.apply(build ?? (() => 'absent'), undefined, ['poe3']);

    expect([odd, build?.('poe1')]).toEqual([null, null]);
    expect(named('plugin.build-unread').map((l) => l['plugin'])).toEqual(['acme']);
    issued.switchOff();
    expect([build?.('poe2'), build?.('poe2')]).toEqual([null, null]);
    expect(asked).toEqual(['poe1']);
    expect(named('plugin.context-closed')).toHaveLength(1);
  });
});

describe('R35: the characters (AC40)', () => {
  const SEEN = {
    ...{ name: 'Character1', class: 'Lich', level: 40, lastSeenAtMs: 5, build: null },
  } as const;

  it('answers after the register window, and an empty list for a game with none, an unknown one, a read that throws and a plugin switched off', () => {
    const { issued, named } = world({
      characters: (game) => {
        if (game === 'poe1') {
          throw new Error('read boom');
        }
        return [SEEN];
      },
    });
    const { characters } = issued.ctx;
    issued.endWindow();
    const odd: unknown = Reflect.apply(characters ?? (() => 'absent'), undefined, ['poe3']);

    expect([characters?.('poe2'), characters?.('poe1'), odd]).toEqual([[SEEN], [], []]);
    expect(named('plugin.characters-unread').map((l) => l['plugin'])).toEqual(['acme']);
    issued.switchOff();
    expect(characters?.('poe2')).toEqual([]);
    expect(world().issued.ctx.characters?.('poe2')).toEqual([]);
  });
});

describe('R45: the prices of uniques (AC49)', () => {
  it('answers after the register window, and unreadable for names that are no texts, an unknown game, a read that throws and a plugin switched off', () => {
    const asked: unknown[] = [];
    const { issued, named } = world({
      uniquePrices: (game, names) => {
        asked.push([game, ...names]);
        if (game === 'poe1') {
          throw new Error('read boom');
        }
        return { state: 'no-pass', league: 'Dawn' };
      },
    });
    const { uniquePrices } = issued.ctx;
    issued.endWindow();
    const odd = (...args: readonly unknown[]): unknown =>
      Reflect.apply(uniquePrices ?? (() => 'absent'), undefined, args);
    const none = { state: 'unreadable', league: null };

    expect(uniquePrices?.('poe2', ['Headhunter'])).toEqual({ state: 'no-pass', league: 'Dawn' });
    const answers = [odd('poe2', [1]), odd('poe2'), odd('poe3', []), uniquePrices?.('poe1', [])];
    expect(answers).toEqual([none, none, none, none]);
    expect(named('plugin.unique-prices-unread')).toHaveLength(3);
    issued.switchOff();
    expect(uniquePrices?.('poe2', [])).toEqual(none);
    expect(asked).toEqual([['poe2', 'Headhunter'], ['poe1']]);
  });
});

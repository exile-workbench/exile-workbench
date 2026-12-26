// @layer unit. S41 R29, R30: the game is looked at by the clock, and the setting is read as the file has it now.
import { fakeClock } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { testModuleContext } from '../../module-context.testing.ts';
import { createMachine } from './machine.ts';
import { PobSettingsSchema } from './settings.ts';

const machine = () => {
  const ctx = testModuleContext('pob');
  const time = fakeClock();
  const seen: { running: boolean | null; section: unknown } = { running: false, section: {} };
  const made = createMachine({
    peers: { ...ctx.peers, game: () => ({ ...ctx.peers.game(), running: seen.running }) },
    clock: { ...ctx.clock, setTimer: time.clock.setTimer },
    settingsFile: {
      ...ctx.settingsFile,
      read: () => ({ ...ctx.settingsFile.read(), pob: seen.section }),
    },
    settings: PobSettingsSchema.parse({ maxEngines: 3 }),
  });
  return { ...made, seen, advance: time.advance };
};

describe('the machine the pool reads', () => {
  it('tells of the game at the next look, once a change, and of nothing after the last listener left', async () => {
    const { seen, advance, onGameChange } = machine();
    const told: (boolean | null)[] = [];
    const leave = onGameChange(() => told.push(seen.running));

    await advance(5000);
    seen.running = true;
    await advance(4999);
    expect(told).toEqual([]);
    await advance(1);
    await advance(5000);
    expect(told).toEqual([true]);
    seen.running = null;
    await advance(5000);
    expect(told).toEqual([true, null]);
    leave();
    seen.running = false;
    await advance(20_000);
    expect(told).toHaveLength(2);
  });

  it('reads the most engines from the settings file at each look', () => {
    const { seen, maxEngines } = machine();

    expect(maxEngines()).toBe(3);
    seen.section = { maxEngines: 1 };
    expect(maxEngines()).toBe(1);
    seen.section = { maxEngines: 'auto' };
    expect(maxEngines()).toBe('auto');
    seen.section = { maxEngines: 400 };
    expect(maxEngines()).toBe(3);
  });

  it('refuses a number of engines that is none', () => {
    const fits = (maxEngines: unknown): boolean =>
      PobSettingsSchema.safeParse({ maxEngines }).success;

    expect([0, 17, 1.5, 'many'].map(fits)).toEqual([false, false, false, false]);
    expect(PobSettingsSchema.parse({})).toEqual({
      enabled: true,
      maxEngines: 'auto',
      buildsFolder: { poe1: '', poe2: '' },
    });
  });

  it('takes a folder of builds on a drive letter alone', () => {
    const fits = (poe2: string): boolean =>
      PobSettingsSchema.safeParse({ buildsFolder: { poe2 } }).success;

    expect(['', String.raw`D:\Games\Builds`, 'D:/Builds'].map(fits)).toEqual([true, true, true]);
    expect(['Builds', String.raw`\\nas\Builds`, 'D:Builds'].map(fits)).toEqual([
      false,
      false,
      false,
    ]);
  });
});

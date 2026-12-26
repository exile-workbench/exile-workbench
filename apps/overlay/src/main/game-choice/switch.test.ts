// @layer unit. S24 R10, R22, AC16: the switch writes the other game, relaunches with --game=<other> before APT's quit
// hook, and the quit leaves a daemon this overlay started running; the tray line names the other game. Fakes only.
import { describe, expect, it } from 'vitest';
import { readChoice } from './choice.ts';
import { memoryDisk } from './memory-disk.testkit.ts';
import { retitleRecords } from './retitle.ts';
import { createGameSwitch, relaunchArgs, retitleArgs } from './switch.ts';

const PATH = 'C:\\data\\ExileWorkbench\\overlay-game.json';

describe('switchGame', () => {
  it('under poe1 with a daemon this overlay started the relaunch fake gets --game=poe2 with the earlier --game=poe1 removed before the quit hook, the file reads poe2, the quit hook runs with POST /shutdown never sent, and the tray line reads Switch to PoE2', async () => {
    const files = new Map([[PATH, '{"v":1,"game":"poe1"}\n']]);
    const events: string[] = [];
    // The launcher's quit for a daemon this overlay started: it sends POST /shutdown (launcher.ts shutdownOnQuit).
    const launcherQuit = async (): Promise<void> => {
      events.push('POST /shutdown');
      return Promise.resolve();
    };
    const quits: Promise<void>[] = [];
    const sw = createGameSwitch({
      profile: 'poe1',
      args: ['main.js', '--game=poe1', '--inspect=0'],
      choicePath: PATH,
      disk: memoryDisk(files),
      relaunch: ({ args }) => events.push(`relaunch ${args.join(' ')}`),
      // APT's quit hook: will-quit runs the mount's quit, which asks the switch whether to stop the daemon.
      quit: () => {
        events.push('quit hook');
        quits.push(sw.daemonQuit(launcherQuit));
      },
      log: () => undefined,
    });

    expect(sw.switchLabel()).toBe('Switch to PoE2');
    sw.switchGame();
    await Promise.all(quits);

    expect(events).toEqual(['relaunch main.js --inspect=0 --game=poe2', 'quit hook']);
    expect(readChoice(PATH, memoryDisk(files))).toBe('poe2');
  });

  it('under poe2 the line reads Switch to PoE1, and a normal quit with no switch still runs the launcher quit', async () => {
    const events: string[] = [];
    const sw = createGameSwitch({
      profile: 'poe2',
      args: ['main.js'],
      choicePath: PATH,
      disk: memoryDisk(new Map()),
      relaunch: () => events.push('relaunch'),
      quit: () => events.push('quit hook'),
      log: () => undefined,
    });

    await sw.daemonQuit(async () => {
      events.push('POST /shutdown');
      return Promise.resolve();
    });

    expect(sw.switchLabel()).toBe('Switch to PoE1');
    expect(events).toEqual(['POST /shutdown']);
  });

  it('a second switch while the first is under way (the tray click and the auto-switch) relaunches once', () => {
    const events: string[] = [];
    const sw = createGameSwitch({
      profile: 'poe1',
      args: ['main.js'],
      choicePath: PATH,
      disk: memoryDisk(new Map()),
      relaunch: ({ args }) => events.push(`relaunch ${args.join(' ')}`),
      quit: () => events.push('quit hook'),
      log: () => undefined,
    });

    sw.switchGame();
    sw.switchGame();

    expect(events).toEqual(['relaunch main.js --game=poe2', 'quit hook']);
  });

  it('a choice file that cannot be written is logged and the relaunch still names the other game', () => {
    const lines: string[] = [];
    const events: string[] = [];
    const sw = createGameSwitch({
      profile: 'poe2',
      args: ['main.js', '--game'],
      choicePath: PATH,
      disk: {
        ...memoryDisk(new Map()),
        rename: () => {
          throw new Error('EPERM');
        },
      },
      relaunch: ({ args }) => events.push(`relaunch ${args.join(' ')}`),
      quit: () => events.push('quit hook'),
      log: (line) => lines.push(line),
    });

    sw.switchGame();

    expect(events).toEqual(['relaunch main.js --game=poe1', 'quit hook']);
    expect(lines[0]).toBe(
      'game-choice: the game choice was not written: EPERM; the relaunch still passes --game=poe1',
    );
    expect(relaunchArgs(['a', '--game=poe2', 'b', '--game=x'], 'poe1')).toEqual([
      'a',
      'b',
      '--game=poe1',
    ]);
  });
});

describe('restartFor (S24 R19b, D1 review W4)', () => {
  it('relaunches the same game with the restart record before the quit hook, leaves the daemon running and the choice file alone, and runs once only', async () => {
    const files = new Map([[PATH, '{"v":1,"game":"poe2"}\n']]);
    const events: string[] = [];
    const quits: Promise<void>[] = [];
    const relaunched: (readonly string[])[] = [];
    const sw = createGameSwitch({
      profile: 'poe2',
      args: ['main.js', '--game=poe2'],
      choicePath: PATH,
      disk: memoryDisk(files),
      relaunch: ({ args }) => {
        relaunched.push(args);
        events.push('relaunch');
      },
      quit: () => {
        events.push('quit hook');
        quits.push(
          sw.daemonQuit(async () => {
            events.push('POST /shutdown');
            return Promise.resolve();
          }),
        );
      },
      log: () => undefined,
    });

    sw.restartFor('Path of Exile 2 (1.0.0)', 7_000);
    sw.restartFor('Path of Exile 2 (1.0.1)', 8_000);
    sw.switchGame();
    await Promise.all(quits);

    expect(events).toEqual(['relaunch', 'quit hook']);
    expect(relaunched).toEqual([
      retitleArgs(['main.js'], 'poe2', { atMs: 7_000, title: 'Path of Exile 2 (1.0.0)' }),
    ]);
    expect(retitleRecords(relaunched[0] ?? [], 7_000)).toEqual([
      { atMs: 7_000, title: 'Path of Exile 2 (1.0.0)' },
    ]);
    expect(files.get(PATH)).toBe('{"v":1,"game":"poe2"}\n');
  });
});

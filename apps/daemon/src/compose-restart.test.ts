// @layer unit. S7 R8a (amended 19.12.2026): an asked-for restart exits 75 whether its close was clean or a closer failed (the failure is still named), and 1 only after a fatal; a shutdown whose closer fails still exits 1.
import { DAEMON_RESTART_EXIT_CODE } from '@exile-workbench/contracts/daemon-place';
import { describe, expect, it } from 'vitest';
import { createLife } from './compose-life.ts';

// A life whose bounds never run out (every closer here settles), with its stderr kept.
const quickLife = () => {
  const stderr: string[] = [];
  const io = { stdout: () => undefined, stderr: (text: string) => stderr.push(text) };
  return { stderr, life: createLife(io, async () => new Promise<void>(() => undefined)) };
};

const broken = () => ({
  what: 'module broken',
  close: async () => Promise.reject(new Error('stop failed')),
});

describe('compose restart exit', () => {
  it('a restart whose close is clean exits 75', async () => {
    const { life } = quickLife();
    life.push({ what: 'store', close: async () => Promise.resolve() });

    life.stop('restart');

    expect(await life.exited).toBe(DAEMON_RESTART_EXIT_CODE);
  });

  it('a restart with a failing closer still exits 75 and names the closer', async () => {
    const { life, stderr } = quickLife();
    life.push(broken());

    life.stop('restart');

    expect(await life.exited).toBe(DAEMON_RESTART_EXIT_CODE);
    expect(stderr).toEqual(['daemon.close: module broken: stop failed\n']);
  });

  it('a shutdown with a failing closer exits 1', async () => {
    const { life } = quickLife();
    life.push(broken());

    life.stop('shutdown');

    expect(await life.exited).toBe(1);
  });

  it('a fatal during a restart exits 1', async () => {
    const { life } = quickLife();
    life.push({ what: 'slow', close: async () => Promise.resolve() });

    life.stop('restart');
    life.fatal(new Error('boom'));

    expect(await life.exited).toBe(1);
  });
});

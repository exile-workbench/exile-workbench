// @layer module. The e2e home cleanup's guards: the pid parser, the running-child check that keeps taskkill off a
// reused pid, and the sweep's scope (prefix folders directly under the temp folder, never through a junction).
import { EventEmitter } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isRunning, loadScaledMs } from '@exile-workbench/config/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { createClock } from '../../src/adapters/clock.ts';
import {
  endElectron,
  HOME_PREFIX,
  isSweepable,
  LEFTOVERS,
  parsePids,
  removeHome,
  sweepHomes,
} from './home-cleanup.ts';

const HOUR_S = 3600;

describe('parsePids', () => {
  it('keeps positive integers one per line, drops blanks, text, 0 and its own pid', () => {
    expect(parsePids('12\r\n\r\n 34 \nabc\n0\n77\n5.5\n-3\n', 77)).toEqual([12, 34]);
  });

  it('an empty answer is no pid', () => {
    expect(parsePids('', 1)).toEqual([]);
  });
});

describe('isRunning', () => {
  it('only a child with a pid and neither an exit code nor a signal runs', () => {
    expect(isRunning({ pid: 10, exitCode: null, signalCode: null })).toBe(true);
    expect(isRunning({ pid: 10, exitCode: 0, signalCode: null })).toBe(false);
    expect(isRunning({ pid: 10, exitCode: null, signalCode: 'SIGTERM' })).toBe(false);
    expect(isRunning({ pid: undefined, exitCode: null, signalCode: null })).toBe(false);
  });
});

describe('endElectron', () => {
  it(
    'ends only once the child is gone: after taskkill a process stays for seconds and the process list already hides it',
    async () => {
      // A pid no process has: taskkill comes back at once, the exit comes later.
      const state: { pid: number; exitCode: number | null; signalCode: null } = {
        pid: 999_999_999,
        exitCode: null,
        signalCode: null,
      };
      const child = Object.assign(new EventEmitter(), state);
      const clock = createClock();
      const gone = clock.wait(1500).then(() => {
        child.exitCode = 1;
        child.emit('exit', 1);
      });
      await endElectron(child);
      expect(isRunning(child)).toBe(false);
      await gone;
    },
    loadScaledMs(20_000),
  );
});

describe('the sweep', () => {
  let root: string | undefined;

  afterEach(() => {
    if (root !== undefined) {
      rmSync(root, { recursive: true, force: true });
    }
    root = undefined;
  });

  /** A fake temp folder and an outside folder, each with a file in it. */
  const layout = () => {
    root = mkdtempSync(join(tmpdir(), 'ew-sweep-test-'));
    const tmp = join(root, 'tmp');
    const outside = join(root, 'outside');
    for (const dir of [tmp, outside]) {
      mkdirSync(dir);
    }
    writeFileSync(join(outside, 'keep.txt'), 'x');
    const old = (path: string): string => {
      mkdirSync(path);
      writeFileSync(join(path, 'f.txt'), 'x');
      const then = createClock().nowMs() / 1000 - 2 * HOUR_S;
      utimesSync(path, then, then);
      return path;
    };
    return { tmp, outside, old };
  };

  it('removes old prefix folders and listed prefix folders directly under tmp, and nothing else', () => {
    const { tmp, outside, old } = layout();
    const stale = old(join(tmp, `${HOME_PREFIX}old`));
    const fresh = join(tmp, `${HOME_PREFIX}fresh`);
    mkdirSync(fresh);
    const listedFresh = join(tmp, `${HOME_PREFIX}listed`);
    mkdirSync(listedFresh);
    const otherName = old(join(tmp, 'someone-else'));
    const nested = join(tmp, 'nest');
    mkdirSync(nested);
    const nestedPrefix = old(join(nested, `${HOME_PREFIX}deep`));
    const junction = join(tmp, `${HOME_PREFIX}junction`);
    symlinkSync(outside, junction, 'junction');
    writeFileSync(
      join(tmp, LEFTOVERS),
      [listedFresh, outside, otherName, nestedPrefix, junction, ''].join('\n'),
    );

    const swept = sweepHomes(tmp);

    expect(swept).toEqual({ ok: true, value: 2 });
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(listedFresh)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
    expect(existsSync(otherName)).toBe(true);
    expect(existsSync(nestedPrefix)).toBe(true);
    expect(existsSync(junction)).toBe(true);
    expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('x');
    expect(readFileSync(join(tmp, LEFTOVERS), 'utf8')).toBe('');
  });

  it('a junction or link named with the prefix is never sweepable, a real prefix folder is', () => {
    const { tmp, outside, old } = layout();
    const junction = join(tmp, `${HOME_PREFIX}j`);
    symlinkSync(outside, junction, 'junction');
    const real = old(join(tmp, `${HOME_PREFIX}r`));
    expect(isSweepable(junction, tmp)).toBe(false);
    expect(isSweepable(real, tmp)).toBe(true);
    expect(isSweepable(join(tmp, LEFTOVERS), tmp)).toBe(false);
  });

  it('removeHome removes a home and, when it cannot, lists it instead of throwing', () => {
    const { tmp } = layout();
    const home = join(tmp, `${HOME_PREFIX}gone`);
    mkdirSync(home);
    expect(removeHome(home, { tmp })).toBe(true);
    expect(existsSync(home)).toBe(false);
    // A removal that fails lists the home for the next sweep.
    const held = join(tmp, `${HOME_PREFIX}held`);
    mkdirSync(held);
    const busy = (): void => {
      throw new Error('EPERM: held');
    };
    expect(removeHome(held, { tmp, remove: busy })).toBe(false);
    expect(existsSync(held)).toBe(true);
    expect(readFileSync(join(tmp, LEFTOVERS), 'utf8')).toBe(`${held}\n`);
    // A leftovers path that cannot be written (a folder there) is reported too, and still nothing throws.
    rmSync(join(tmp, LEFTOVERS));
    mkdirSync(join(tmp, LEFTOVERS));
    expect(removeHome(held, { tmp, remove: busy })).toBe(false);
  });
});

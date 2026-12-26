// @layer unit. S6 R25, S7 R11: the launcher starts the branded node copy only when the source hash its stamp records equals tools/node/node.sha256; a mismatch, a missing or a bad stamp is refused, naming the fix.
import type { Result } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { Spawner } from './launcher/spawn.ts';
import { checkNodePin, pinnedSpawner } from './node-pin.ts';

const PIN = 'C:\\repo\\tools\\node\\node.sha256';
const STAMP = 'C:\\repo\\.build\\bin\\exile-workbench-daemon.json';
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

const files =
  (map: Record<string, string>) =>
  (path: string): Result<string, string> =>
    path in map ? { ok: true, value: map[path] ?? '' } : { ok: false, error: `ENOENT ${path}` };

describe('checkNodePin', () => {
  it('a stamp whose source equals the pin passes, whitespace around the pin ignored', () => {
    const readText = files({ [PIN]: `${A}\n`, [STAMP]: JSON.stringify({ source: A, ico: B }) });
    expect(checkNodePin({ pinFile: PIN, stampFile: STAMP, readText })).toEqual({
      ok: true,
      value: A,
    });
  });

  it('a stamp of another source is refused naming both hashes and the rebuild', () => {
    const readText = files({ [PIN]: A, [STAMP]: JSON.stringify({ source: B, ico: B }) });
    const out = checkNodePin({ pinFile: PIN, stampFile: STAMP, readText });
    expect(out.ok).toBe(false);
    expect(out.ok ? '' : out.error).toContain(A);
    expect(out.ok ? '' : out.error).toContain(B);
    expect(out.ok ? '' : out.error).toContain('build-overlay');
  });

  it('a missing stamp, a stamp that is not the shape and a missing pin are refused naming the file', () => {
    for (const [map, named] of [
      [{ [PIN]: A }, STAMP],
      [{ [PIN]: A, [STAMP]: '{"source":1}' }, STAMP],
      [{ [PIN]: A, [STAMP]: 'not json' }, STAMP],
      [{ [STAMP]: JSON.stringify({ source: A, ico: B }) }, PIN],
    ] as const) {
      const out = checkNodePin({ pinFile: PIN, stampFile: STAMP, readText: files(map) });
      expect(out.ok ? '' : out.error, JSON.stringify(map)).toContain(named);
    }
  });
});

describe('pinnedSpawner', () => {
  const COMMAND = {
    nodeExe: 'C:\\repo\\d.exe',
    bundle: 'C:\\repo\\daemon.mjs',
    dataDir: 'C:\\data',
  };
  const recording = () => {
    const calls: string[] = [];
    const spawn: Spawner = (command) => {
      calls.push(command.nodeExe);
      return {
        pid: 1,
        exited: Promise.resolve({ code: 0, stderr: '', error: null }),
        release: () => undefined,
        kill: () => undefined,
      };
    };
    return { calls, spawn };
  };

  it('a refused pin starts nothing and the child ends at once with the reason as its start error', async () => {
    const { calls, spawn } = recording();
    const child = pinnedSpawner(spawn, () => ({ ok: false, error: 'pin mismatch' }))(COMMAND);
    expect(calls).toEqual([]);
    await expect(child.exited).resolves.toEqual({ code: null, stderr: '', error: 'pin mismatch' });
  });

  it('a pin that holds spawns the command as given, and the pin is read only when a spawn is asked', () => {
    const { calls, spawn } = recording();
    let checks = 0;
    const spawner = pinnedSpawner(spawn, () => {
      checks += 1;
      return { ok: true, value: 'a'.repeat(64) };
    });
    expect(checks).toBe(0);
    spawner(COMMAND);
    expect([checks, calls]).toEqual([1, [COMMAND.nodeExe]]);
  });
});

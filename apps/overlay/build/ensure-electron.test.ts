// @layer unit. The overlay build gets the Electron binary electron's own path.txt names, running install.js only when it is missing, and fails naming the cause.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ensureElectron } from './ensure-electron.mjs';

const DIR = join('fake', 'node_modules', 'electron');
const PATH_TXT = join(DIR, 'path.txt');
const EXE = join(DIR, 'dist', 'electron.exe');

/** A fake electron folder: `files` holds what is on disk, `onInstall` is what install.js writes and returns. */
const fakeElectron = (
  files: Record<string, string>,
  onInstall: { readonly writes: Record<string, string>; readonly code: number | null } = {
    writes: {},
    code: 0,
  },
) => {
  const disk = new Map(Object.entries(files));
  const runs: string[] = [];
  const deps = {
    dir: DIR,
    exists: (path: string) => disk.has(path),
    readText: (path: string) => disk.get(path),
    install: async (script: string) => {
      runs.push(script);
      for (const [path, text] of Object.entries(onInstall.writes)) {
        disk.set(path, text);
      }
      return Promise.resolve({ code: onInstall.code });
    },
  };
  return { deps, runs };
};

describe('ensureElectron', () => {
  it('a present binary is used as electron reports it, and install.js never runs', async () => {
    const { deps, runs } = fakeElectron({ [PATH_TXT]: 'electron.exe', [EXE]: 'bin' });

    const result = await ensureElectron(deps);

    expect(result).toEqual({ ok: true, exe: EXE, installed: false });
    expect(runs).toEqual([]);
  });

  it('a fresh install with no dist runs install.js once and returns the binary it wrote', async () => {
    const { deps, runs } = fakeElectron(
      {},
      { writes: { [PATH_TXT]: 'electron.exe\n', [EXE]: 'bin' }, code: 0 },
    );

    const result = await ensureElectron(deps);

    expect(result).toEqual({ ok: true, exe: EXE, installed: true });
    expect(runs).toEqual([join(DIR, 'install.js')]);
  });

  it('a path.txt whose binary was deleted runs install.js', async () => {
    const { deps, runs } = fakeElectron(
      { [PATH_TXT]: 'electron.exe' },
      { writes: { [EXE]: 'bin' }, code: 0 },
    );

    expect(await ensureElectron(deps)).toEqual({ ok: true, exe: EXE, installed: true });
    expect(runs).toHaveLength(1);
  });

  it('install.js exiting non-zero fails naming the script and its exit code', async () => {
    const { deps } = fakeElectron({}, { writes: {}, code: 1 });

    const result = await ensureElectron(deps);

    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toContain(`${join(DIR, 'install.js')} failed with exit 1`);
  });

  it('install.js exiting 0 without the binary fails naming the missing file', async () => {
    const { deps } = fakeElectron({}, { writes: { [PATH_TXT]: 'electron.exe' }, code: 0 });

    const result = await ensureElectron(deps);

    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toContain(`${EXE} is missing`);
  });
});

// @layer module. Flags and the data folder (S7 R1, R3, AC2, AC4's default, S9 R28): parseFlags, parseRebuildFlags, resolvePort, ensureDataDir and findRepoRoot.
// eslint-disable-next-line no-restricted-imports -- the test builds and removes its own temp data folders
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnTracked } from '@exile-workbench/config/testing';
import { DEFAULT_DAEMON_PORT } from '@exile-workbench/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFsAdapter } from '../adapters/fs.ts';
import { ensureDataDir, findRepoRoot } from './data-dir.ts';
import { parseFlags, parseRebuildFlags, resolvePort, type StartStep } from './flags.ts';

const ICACLS = 'C:\\Windows\\System32\\icacls.exe';
const LOCAL_APP_DATA = 'C:\\Users\\someone\\AppData\\Local';

const icacls = async (args: readonly string[]): Promise<number | null> => {
  const child = spawnTracked(ICACLS, args, { stdio: 'ignore' });
  return new Promise((done) => {
    child.once('exit', (code) => {
      done(code);
    });
  });
};

const reasonOf = <T>(step: StartStep<T>): string => (step.ok ? 'ok' : step.error.reason);

// The 8.3 short name cmd reports for a path; the path itself when the volume makes none.
const shortName = async (path: string): Promise<string> => {
  const child = spawnTracked('cmd.exe', ['/d', '/c', `for %I in ("${path}") do @echo %~sI`], {
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsVerbatimArguments: true,
  });
  const out: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => out.push(chunk.toString('utf8')));
  await new Promise((done) => {
    child.once('exit', done);
  });
  return out.join('').trim();
};

const thisDir = dirname(fileURLToPath(import.meta.url));

describe('flags', () => {
  const fs = createFsAdapter();
  let temp = '';
  let repoRoot = '';

  beforeEach(async () => {
    temp = await mkdtemp(join(tmpdir(), 'ew-flags-'));
    repoRoot = (await findRepoRoot(thisDir, fs)) ?? '';
  });

  afterEach(async () => {
    await rm(temp, { recursive: true, force: true });
  });

  const parse = (argv: readonly string[]) =>
    parseFlags({ argv, localAppData: LOCAL_APP_DATA, repoRoot, fs });

  it('a relative or in-repo --data-dir is daemon.bad-flag and a read-only folder is daemon.data-dir', async () => {
    expect(repoRoot).not.toBe('');
    expect(reasonOf(parse(['--data-dir', '.\\x']))).toBe('bad-flag');
    expect(reasonOf(parse(['--data-dir', join(repoRoot, 'apps', 'x')]))).toBe('bad-flag');
    expect(reasonOf(parse(['--data-dir', temp]))).toBe('ok');

    const readOnly = join(temp, 'read-only');
    await fs.makeDir(readOnly);
    const account = userInfo().username;
    expect(await icacls([readOnly, '/deny', `${account}:(W)`])).toBe(0);
    try {
      expect(reasonOf(await ensureDataDir(readOnly, fs))).toBe('data-dir');
    } finally {
      expect(await icacls([readOnly, '/remove:d', account])).toBe(0);
    }
    expect(reasonOf(await ensureDataDir(readOnly, fs))).toBe('ok');
  });

  it('refuses every not-fully-qualified path as bad-flag', () => {
    for (const path of ['x', '', '\\x', 'C:x', '\\\\?\\C:\\x', '\\\\.\\C:\\x', '../x']) {
      expect(reasonOf(parse(['--data-dir', path])), path).toBe('bad-flag');
    }
  });

  it('refuses the repo root reached through .. segments, another drive-letter case or forward slashes', () => {
    const lowerDrive = repoRoot.charAt(0).toLowerCase() + repoRoot.slice(1);
    const upper = repoRoot.toUpperCase();
    const cases = [
      repoRoot,
      join(repoRoot, 'apps'),
      `${lowerDrive}\\apps\\x`,
      `${upper}\\APPS`,
      `${dirname(repoRoot)}\\outside\\..\\${repoRoot.slice(dirname(repoRoot).length + 1)}\\x`,
      `${repoRoot}\\x\\..\\..\\${repoRoot.slice(dirname(repoRoot).length + 1)}`,
      repoRoot.replaceAll('\\', '/') + '/data',
    ];
    for (const path of cases) {
      expect(reasonOf(parse(['--data-dir', path])), path).toBe('bad-flag');
    }
    expect(reasonOf(parse(['--data-dir', `${repoRoot}-sibling`]))).toBe('ok');
    expect(reasonOf(parse(['--data-dir', join(repoRoot, '..', 'beside')]))).toBe('ok');
  });

  describe('an alias of the repo root refuses (file identity, not the string)', () => {
    // A stand-in repo with a long name in the temp folder, so the C: volume gives it an 8.3 name.
    const aliasRoot = async (): Promise<string> => {
      const root = join(temp, 'exile-workbench-alias-root');
      await mkdir(root);
      return root;
    };
    const parseIn = (root: string, dataDir: string) =>
      parseFlags({
        argv: ['--data-dir', dataDir],
        localAppData: LOCAL_APP_DATA,
        repoRoot: root,
        fs,
      });

    // Both cases need the Windows defaults of the temp folder's volume: 8.3 names on the system
    // volume and the administrative share; the assertion names the missing one.
    it('its 8.3 short name', async () => {
      const root = await aliasRoot();
      const short = await shortName(root);
      expect(short, `the volume of ${root} makes no 8.3 names`).not.toBe(root);
      expect(short).not.toBe('');
      expect(reasonOf(parseIn(root, join(short, 'x')))).toBe('bad-flag');
      expect(reasonOf(parseIn(root, short))).toBe('bad-flag');
      expect(reasonOf(parseIn(root, join(temp, 'beside')))).toBe('ok');
    });

    it('its \\\\localhost\\<drive>$ form', async () => {
      const root = await aliasRoot();
      const unc = `\\\\localhost\\${root.charAt(0)}$${root.slice(2)}`;
      expect(fs.identity(unc), `the administrative share ${unc} is not reachable`).not.toBeNull();
      expect(reasonOf(parseIn(root, join(unc, 'data', 'x')))).toBe('bad-flag');
      expect(reasonOf(parseIn(root, join(temp, 'beside')))).toBe('ok');
    });

    it('a junction that points into it', async () => {
      const root = await aliasRoot();
      const junction = join(temp, 'junction-to-root');
      await mkdir(join(root, 'apps'));
      await symlink(join(root, 'apps'), junction, 'junction');
      expect(reasonOf(parseIn(root, join(junction, 'x')))).toBe('bad-flag');
    });
  });

  it('a data folder that is a file, or sits under a file, is daemon.data-dir', async () => {
    const file = join(temp, 'a-file');
    await writeFile(file, 'x');
    expect(reasonOf(await ensureDataDir(file, fs))).toBe('data-dir');
    expect(reasonOf(await ensureDataDir(join(file, 'below'), fs))).toBe('data-dir');
  });

  it('creates an absent data folder and returns it', async () => {
    const dataDir = join(temp, 'new', 'nested');
    expect(await ensureDataDir(dataDir, fs)).toEqual({ ok: true, value: dataDir });
    expect(await fs.kind(dataDir)).toBe('dir');
    expect(await fs.kind(join(dataDir, 'daemon.write-check'))).toBe('absent');
  });

  it('defaults to %LOCALAPPDATA%\\ExileWorkbench, no port, log level info', () => {
    expect(parse([])).toEqual({
      ok: true,
      value: {
        dataDir: `${LOCAL_APP_DATA}\\ExileWorkbench`,
        port: null,
        logLevel: 'info',
        noPlugins: false,
      },
    });
    expect(reasonOf(parseFlags({ argv: [], localAppData: undefined, repoRoot, fs }))).toBe(
      'data-dir',
    );
    expect(reasonOf(parseFlags({ argv: [], localAppData: 'rel', repoRoot, fs }))).toBe('data-dir');
  });

  it('reads --port 0..65535 and --log-level, both spellings', () => {
    expect(parse(['--data-dir', temp, '--port', '0', '--log-level', 'trace'])).toEqual({
      ok: true,
      value: { dataDir: temp, port: 0, logLevel: 'trace', noPlugins: false },
    });
    expect(parse([`--data-dir=${temp}`, '--port=65535'])).toEqual({
      ok: true,
      value: { dataDir: temp, port: 65535, logLevel: 'info', noPlugins: false },
    });
  });

  it('reads --no-plugins (S48 R21)', () => {
    expect(parse(['--data-dir', temp, '--no-plugins'])).toEqual({
      ok: true,
      value: { dataDir: temp, port: null, logLevel: 'info', noPlugins: true },
    });
    expect(parse(['--data-dir', temp, '--no-plugins=yes']).ok).toBe(false);
  });

  it('refuses unknown flags, positionals, missing values and bad values as bad-flag', () => {
    const bad = [
      ['--verbose'],
      ['extra'],
      ['--port'],
      ['--port', '65536'],
      ['--port', '-1'],
      ['--port', '1.5'],
      ['--port', '080'],
      ['--port', ' 80'],
      ['--log-level', 'fatal'],
      ['--log-level', 'INFO'],
    ];
    for (const argv of bad) {
      expect(reasonOf(parse(argv)), argv.join(' ')).toBe('bad-flag');
    }
  });

  it('resolves the port: the flag, else the setting, else 17860', () => {
    expect(DEFAULT_DAEMON_PORT).toBe(17860);
    expect(resolvePort({ flag: null, setting: undefined })).toBe(17860);
    expect(resolvePort({ flag: null, setting: 18000 })).toBe(18000);
    expect(resolvePort({ flag: 0, setting: 18000 })).toBe(0);
  });

  it('--rebuild verify and --rebuild repair --from 2026-10-30 parse with the data folder rules of a normal start, and --from without --rebuild, a bad mode or a bad day refuse with bad-flag', () => {
    const rebuild = (argv: readonly string[]) =>
      parseRebuildFlags({ argv, localAppData: LOCAL_APP_DATA, repoRoot, fs });
    expect(rebuild(['--rebuild', 'verify'])).toEqual({
      ok: true,
      value: { dataDir: `${LOCAL_APP_DATA}\\ExileWorkbench`, mode: 'verify', from: null },
    });
    expect(rebuild(['--rebuild', 'repair', '--data-dir', temp, '--from', '2026-10-30'])).toEqual({
      ok: true,
      value: { dataDir: temp, mode: 'repair', from: '2026-10-30' },
    });
    expect(rebuild(['--rebuild=verify', '--from=2028-02-29']).ok).toBe(true);
    // A normal start's data folder rules: relative, in-repo and no LOCALAPPDATA refuse as there.
    expect(reasonOf(rebuild(['--rebuild', 'verify', '--data-dir', '.\\x']))).toBe('bad-flag');
    expect(reasonOf(rebuild(['--rebuild', 'repair', '--data-dir', join(repoRoot, 'x')]))).toBe(
      'bad-flag',
    );
    expect(
      reasonOf(
        parseRebuildFlags({ argv: ['--rebuild', 'verify'], localAppData: undefined, repoRoot, fs }),
      ),
    ).toBe('data-dir');
    const bad = [
      ['--from', '2026-10-30'],
      ['--data-dir', temp],
      ['--rebuild', 'fix'],
      ['--rebuild', 'VERIFY'],
      ['--rebuild'],
      ['--rebuild', 'repair', '--from', '2026-02-29'],
      ['--rebuild', 'repair', '--from', '2026-13-01'],
      ['--rebuild', 'repair', '--from', '2026-10-00'],
      ['--rebuild', 'repair', '--from', '30.10.2026'],
      ['--rebuild', 'repair', '--from', '2026-10-30x'],
      ['--rebuild', 'verify', '--port', '0'],
      ['--rebuild', 'verify', 'extra'],
    ];
    for (const argv of bad) {
      expect(reasonOf(rebuild(argv)), argv.join(' ')).toBe('bad-flag');
    }
    // A normal start never takes the rebuild flags.
    expect(reasonOf(parse(['--from', '2026-10-30']))).toBe('bad-flag');
    expect(reasonOf(parse(['--rebuild', 'verify']))).toBe('bad-flag');
  });

  it('--rebuild liquidity parses with the data folder rules of a normal start and --from with liquidity refuses with bad-flag', () => {
    const rebuild = (argv: readonly string[]) =>
      parseRebuildFlags({ argv, localAppData: LOCAL_APP_DATA, repoRoot, fs });
    expect(rebuild(['--rebuild', 'liquidity'])).toEqual({
      ok: true,
      value: { dataDir: `${LOCAL_APP_DATA}\\ExileWorkbench`, mode: 'liquidity', from: null },
    });
    expect(rebuild(['--rebuild=liquidity', '--data-dir', temp])).toEqual({
      ok: true,
      value: { dataDir: temp, mode: 'liquidity', from: null },
    });
    expect(reasonOf(rebuild(['--rebuild', 'liquidity', '--data-dir', '.\\x']))).toBe('bad-flag');
    expect(
      reasonOf(
        parseRebuildFlags({
          argv: ['--rebuild', 'liquidity'],
          localAppData: undefined,
          repoRoot,
          fs,
        }),
      ),
    ).toBe('data-dir');
    expect(reasonOf(rebuild(['--rebuild', 'liquidity', '--from', '2026-10-30']))).toBe('bad-flag');
    expect(reasonOf(rebuild(['--rebuild', 'LIQUIDITY']))).toBe('bad-flag');
  });

  it('finds no repo root above a folder outside the repo', async () => {
    expect(await findRepoRoot(temp, fs)).toBeNull();
  });
});

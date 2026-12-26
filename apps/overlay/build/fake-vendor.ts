// Throwaway git repos for the vendor tests (S6 R1, AC1): a fake upstream repo, a fake superproject that pins it as a submodule, all offline under a temp folder.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { spawnTracked } from '@exile-workbench/config/testing';

export type FakeFiles = Readonly<Record<string, string>>;

// A git call that never exits (a credential or editor prompt) is killed and thrown, so the vendor test fails by name.
const GIT_TIMEOUT_MS = 30_000;

type ScriptRun = { readonly code: number | null; readonly stdout: string; readonly stderr: string };

/** Runs a node script to its exit and returns its code and output. */
export const runScript = async (script: string, args: readonly string[]): Promise<ScriptRun> => {
  const child = spawnTracked(process.execPath, [script, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const out: string[] = [];
  const err: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => out.push(chunk.toString('utf8')));
  child.stderr?.on('data', (chunk: Buffer) => err.push(chunk.toString('utf8')));
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  return { code, stdout: out.join(''), stderr: err.join('') };
};

/** A unified diff of the second line of a two-line file whose first line is `header`, as `git diff` writes it. */
export const linePatch = (
  file: string,
  change: { readonly from: string; readonly to: string },
): string =>
  [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    '@@ -1,2 +1,2 @@',
    ' header',
    `-${change.from}`,
    `+${change.to}`,
    '',
  ].join('\n');

// No identity, signing or hooks of the machine reach the throwaway repos; file:// submodules are allowed.
const isolated = (): readonly string[] => [
  '-c',
  'user.name=ew-test',
  '-c',
  'user.email=user@example.com',
  '-c',
  'commit.gpgsign=false',
  '-c',
  'core.autocrlf=false',
  '-c',
  `core.hooksPath=${join(tmpdir(), 'ew-fake-vendor-no-hooks')}`,
  '-c',
  'protocol.file.allow=always',
  '-c',
  'init.defaultBranch=main',
];

/** Runs git in dir and returns its trimmed stdout; a non-zero exit throws with git's stderr. */
export const runGit = (dir: string, args: readonly string[]): string => {
  const out = spawnSync('git', [...isolated(), ...args], {
    cwd: dir,
    encoding: 'utf8',
    windowsHide: true,
    timeout: GIT_TIMEOUT_MS,
  });
  if (out.error !== undefined) {
    throw new Error(`git ${args.join(' ')} in ${dir} did not start or end: ${out.error.message}`);
  }
  if (out.status !== 0) {
    throw new Error(`git ${args.join(' ')} in ${dir} exited ${String(out.status)}: ${out.stderr}`);
  }
  return out.stdout.trim();
};

const writeFiles = (dir: string, files: FakeFiles): void => {
  for (const [path, text] of Object.entries(files)) {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
};

/** Temp folders a test makes and removes after each test. */
export const tempFolders = (prefix: string): { make: () => string; removeAll: () => void } => {
  const made: string[] = [];
  return {
    make: () => {
      const dir = mkdtempSync(join(tmpdir(), prefix));
      made.push(dir);
      return dir;
    },
    removeAll: () => {
      for (const dir of made.splice(0)) {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
};

/** Writes files into the repo at dir (created on the first call) and commits them; returns the commit. */
export const makeFakeVendor = (dir: string, files: FakeFiles): string => {
  mkdirSync(dir, { recursive: true });
  runGit(dir, ['init', '-q']);
  writeFiles(dir, files);
  runGit(dir, ['add', '--', ...Object.keys(files)]);
  runGit(dir, ['commit', '-q', '--no-verify', '-m', 'fake vendor commit']);
  return runGit(dir, ['rev-parse', 'HEAD']);
};

/** A superproject at dir pinning each vendor repo at its HEAD as vendor/<name>, plus files (the patches), committed. */
export const makeFakeSuperproject = (
  dir: string,
  spec: { readonly vendors: Readonly<Record<string, string>>; readonly files: FakeFiles },
): void => {
  mkdirSync(dir, { recursive: true });
  runGit(dir, ['init', '-q']);
  for (const [name, repo] of Object.entries(spec.vendors)) {
    runGit(dir, ['submodule', 'add', '-q', repo, `vendor/${name}`]);
  }
  writeFiles(dir, spec.files);
  runGit(dir, ['add', '-A']);
  runGit(dir, ['commit', '-q', '--no-verify', '-m', 'fake superproject']);
};

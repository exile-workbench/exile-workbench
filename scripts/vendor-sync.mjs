// Moves a vendor pin (S6 R1, ADR-0005): checks out vendor/<name> at the commit, stages the new pin and applies patches/<name>/*.patch in name order on a scratch worktree of it, naming each that fails.
// Usage: node scripts/vendor-sync.mjs <vendor> <commit> [--root <dir>]. Exit 0 every patch applies, 1 the pin moved and the named patches fail, 2 did not run.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import console from 'node:console';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';

const DEFAULT_ROOT = fileURLToPath(new URL('../', import.meta.url));

class DidNotRun extends Error {}

/**
 * @param {readonly string[]} args
 * @param {string} cwd
 */
const git = (args, cwd) => {
  const out = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (out.error !== undefined) {
    throw new DidNotRun(`git ${args.join(' ')} did not start: ${out.error.message}`);
  }
  return { code: out.status, stdout: out.stdout.trim(), stderr: out.stderr.trim() };
};

/**
 * @param {readonly string[]} args
 * @param {string} cwd
 */
const mustGit = (args, cwd) => {
  const out = git(args, cwd);
  if (out.code !== 0) {
    throw new DidNotRun(`git ${args.join(' ')} failed: ${out.stderr}`);
  }
  return out.stdout;
};

/** @param {string} dir */
const patchesOf = (dir) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith('.patch'))
        .sort((a, b) => (a < b ? -1 : 1)) // ordinal: file names in one folder are unique
    : [];

/** @param {{ readonly sub: string, readonly commit: string }} pin */
const resolveCommit = ({ sub, commit }) => {
  const local = git(['rev-parse', '--verify', '--quiet', `${commit}^{commit}`], sub);
  if (local.code === 0) {
    return local.stdout;
  }
  // The commit is not in the clone yet: one fetch of it from the upstream remote.
  mustGit(['fetch', '-q', 'origin', commit], sub);
  return mustGit(['rev-parse', '--verify', `${commit}^{commit}`], sub);
};

/**
 * Patches stack: each is applied on top of the ones before it, a failing one is named and skipped.
 * @param {{ readonly sub: string, readonly sha: string, readonly patchDir: string }} run
 */
const failingPatches = ({ sub, sha, patchDir }) => {
  const scratch = mkdtempSync(join(tmpdir(), 'ew-vendor-sync-'));
  const tree = join(scratch, 'tree');
  mustGit(['worktree', 'add', '-q', '--detach', tree, sha], sub);
  try {
    return patchesOf(patchDir).flatMap((file) => {
      const out = git(['apply', join(patchDir, file)], tree);
      return out.code === 0 ? [] : [{ file, error: out.stderr }];
    });
  } finally {
    git(['worktree', 'remove', '--force', tree], sub);
    rmSync(scratch, { recursive: true, force: true });
  }
};

/** @param {{ readonly root: string, readonly name: string, readonly commit: string }} sync */
const sync = ({ root, name, commit }) => {
  const sub = join(root, 'vendor', name);
  if (!existsSync(join(sub, '.git'))) {
    throw new DidNotRun(`vendor/${name} is not a checked-out submodule`);
  }
  if (mustGit(['status', '--porcelain'], sub) !== '') {
    throw new DidNotRun(`vendor/${name} has local changes: commit or discard them first`);
  }
  const sha = resolveCommit({ sub, commit });
  mustGit(['checkout', '-q', '--detach', sha], sub);
  mustGit(['add', '--', `vendor/${name}`], root);
  const failed = failingPatches({ sub, sha, patchDir: join(root, 'patches', name) });
  for (const { file, error } of failed) {
    console.error(`vendor-sync: patches/${name}/${file} does not apply on ${sha}: ${error}`);
  }
  console.log(
    `vendor-sync: vendor/${name} pinned at ${sha} (staged), ${String(failed.length)} patches fail. Record the pin in apps/overlay/VENDOR.md`,
  );
  return failed.length === 0 ? 0 : 1;
};

const USAGE = 'usage: node scripts/vendor-sync.mjs <vendor> <commit> [--root <dir>]';

/** The vendor, the commit and the root from the command line. */
const parseCommand = () => {
  /** @type {{ values: { root?: string | undefined }, positionals: string[] }} */
  let args;
  try {
    args = parseArgs({ options: { root: { type: 'string' } }, allowPositionals: true });
  } catch (error) {
    throw new DidNotRun(`${String(error)}. ${USAGE}`, { cause: error });
  }
  const [name, commit] = args.positionals;
  if (args.positionals.length !== 2 || name === undefined || commit === undefined) {
    throw new DidNotRun(USAGE);
  }
  return { root: resolve(args.values.root ?? DEFAULT_ROOT), name, commit };
};

/** @param {unknown} error */
const exitCodeOf = (error) => {
  if (error instanceof DidNotRun) {
    console.error(`vendor-sync: did not run: ${error.message}`);
    return 2;
  }
  throw error;
};

const main = () => {
  try {
    return sync(parseCommand());
  } catch (error) {
    return exitCodeOf(error);
  }
};

process.exitCode = main();

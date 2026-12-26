// The patched vendor trees (S6 R1, ADR-0005): checks out vendor/apt and vendor/ee2 at the pins the superproject records, copies each to .build/vendor/<name>/ and applies patches/<name>/*.patch in name order, the submodules left untouched.
// Usage: node apps/overlay/build/build-vendor.mjs [--root <dir>]. Exit 0 built, 1 a patch does not apply (named), 2 did not run.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import console from 'node:console';
import { basename, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';

/** The patched trees, in build order. */
const vendors = () => ['apt', 'ee2'];

// The copy carries the checked-out files only: never the submodule's git link or an install.
/** @param {string} path */
const copied = (path) => !['.git', 'node_modules'].includes(basename(path));

class Refusal extends Error {}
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

/** @param {string} dir */
const patchesOf = (dir) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith('.patch'))
        .sort((a, b) => (a < b ? -1 : 1)) // ordinal: file names in one folder are unique
    : [];

/**
 * The copy is its own git repo: .build/ sits inside the superproject, where `git apply` would take
 * paths from the superproject's top and skip every file outside the current folder.
 * @param {{ readonly root: string, readonly name: string }} vendor
 */
const buildOne = ({ root, name }) => {
  const source = join(root, 'vendor', name);
  if (!existsSync(join(source, '.git'))) {
    throw new DidNotRun(`vendor/${name} is not checked out. Fix: git submodule update --init`);
  }
  const pin = git(['rev-parse', 'HEAD'], source).stdout;
  const target = join(root, '.build', 'vendor', name);
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  cpSync(source, target, { recursive: true, filter: copied });
  if (git(['init', '-q'], target).code !== 0) {
    throw new DidNotRun(`git init in ${target} failed`);
  }
  const patchDir = join(root, 'patches', name);
  const patches = patchesOf(patchDir);
  for (const file of patches) {
    const patch = join(patchDir, file);
    for (const step of [
      ['apply', '--check', patch],
      ['apply', patch],
    ]) {
      const out = git(step, target);
      if (out.code !== 0) {
        throw new Refusal(`patches/${name}/${file} does not apply on ${pin}: ${out.stderr}`);
      }
    }
  }
  console.log(
    `build-vendor: ${name} ${pin} + ${String(patches.length)} patches -> .build/vendor/${name}`,
  );
};

/** @param {string} root */
const build = (root) => {
  const update = git(
    ['submodule', 'update', '--init', '--', ...vendors().map((n) => `vendor/${n}`)],
    root,
  );
  if (update.code !== 0) {
    throw new DidNotRun(`git submodule update failed: ${update.stderr}`);
  }
  for (const name of vendors()) {
    buildOne({ root, name });
  }
};

/** The --root argument, else the repo this file lives in. */
const rootArg = () => {
  try {
    const { values } = parseArgs({ options: { root: { type: 'string' } } });
    return resolve(values.root ?? fileURLToPath(new URL('../../../', import.meta.url)));
  } catch (error) {
    throw new DidNotRun(error instanceof Error ? error.message : String(error), { cause: error });
  }
};

/** @param {unknown} error */
const exitCodeOf = (error) => {
  if (error instanceof Refusal) {
    console.error(`build-vendor: ${error.message}`);
    return 1;
  }
  if (error instanceof DidNotRun) {
    console.error(`build-vendor: did not run: ${error.message}`);
    return 2;
  }
  throw error;
};

const main = () => {
  try {
    build(rootArg());
    return 0;
  } catch (error) {
    return exitCodeOf(error);
  }
};

process.exitCode = main();

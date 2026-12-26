// The patched vendor copy both core bundles build from (S23 R4 for APT, S6 R14 amendment of 11.12.2026 for EE2): a
// vendor folder copied to its own git repo under generated/, each named patch checked then applied: patchTree, patchesIn.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

/** A failed step: `code` 1 a patch does not apply (named), 2 the step did not run (build-vendor's codes). */
type TreeFailure = (code: 1 | 2, message: string) => Error;

/** `patches/<vendor>/*.patch` in name order (ordinal: names in one folder are unique). */
export const patchesIn = (patchDir: string): string[] =>
  existsSync(patchDir)
    ? readdirSync(patchDir)
        .filter((name) => name.endsWith('.patch'))
        .toSorted((a, b) => (a < b ? -1 : 1))
    : [];

const git = (args: readonly string[], cwd: string, fail: TreeFailure) => {
  // lift-verified 2026-11-29 sonarjs/no-os-command-from-path fires on spawnSync('git') without it
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- S23 R4: the developer's git on PATH, as the vendor tools
  const out = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  if (out.error !== undefined) {
    throw fail(2, `git ${args.join(' ')} did not start: ${out.error.message}`);
  }
  return { code: out.status, stderr: out.stderr.trim() };
};

/** The copy carries the checked-out files only: never the submodule's git link or an install. */
const copied = (path: string): boolean => !['.git', 'node_modules'].includes(basename(path));

export type TreeSpec = {
  /** The vendor folder (`vendor/<name>`). */
  readonly source: string;
  /** The copy, emptied first. */
  readonly tree: string;
  /** `patches/<name>`. */
  readonly patchDir: string;
  /** The patch files applied, in this order. */
  readonly patches: readonly string[];
  /** The folders copied, relative to `source`; the whole folder when absent. */
  readonly folders?: readonly string[];
  /** `apt`, `ee2`: names the patch in a failure. */
  readonly vendor: string;
  readonly pin: string;
  readonly fail: TreeFailure;
};

/** `source` (or its `folders`) copied to `tree`, made its own git repo, every patch checked then applied. */
export const patchTree = (spec: TreeSpec): void => {
  rmSync(spec.tree, { recursive: true, force: true });
  mkdirSync(spec.tree, { recursive: true });
  for (const folder of spec.folders ?? ['.']) {
    cpSync(join(spec.source, folder), join(spec.tree, folder), { recursive: true, filter: copied });
  }
  if (git(['init', '-q'], spec.tree, spec.fail).code !== 0) {
    throw spec.fail(2, `git init in ${spec.tree} failed`);
  }
  for (const file of spec.patches) {
    const patch = join(spec.patchDir, file);
    for (const step of [
      ['apply', '--check', patch],
      ['apply', patch],
    ] as const) {
      const out = git(step, spec.tree, spec.fail);
      if (out.code !== 0) {
        throw spec.fail(
          1,
          `patches/${spec.vendor}/${file} does not apply on ${spec.pin}: ${out.stderr}`,
        );
      }
    }
  }
};

/** A leftover tree of a run that crashed is swept once it is this old (a live build takes seconds). */
const STALE_MS = 60 * 60 * 1000;

/** Removes `<parent>/<prefix>*` folders an hour older than `fresh` (this build's own, just made): what a crashed build left. */
const sweepStale = (parent: string, prefix: string, fresh: string): void => {
  // The file system's clock, read off the folder just made: no wall clock in the step.
  const nowMs = statSync(fresh).mtimeMs;
  for (const name of existsSync(parent) ? readdirSync(parent) : []) {
    const path = join(parent, name);
    if (name.startsWith(prefix) && nowMs - statSync(path).mtimeMs > STALE_MS) {
      rmSync(path, { recursive: true, force: true });
    }
  }
};

/**
 * `spec` patched into a fresh `<parent>/<prefix>XXXXXX` folder of this call alone, `use` run on it, the folder removed
 * after, also on a failure: two builds at once never share a tree (a shared one let one bundle an unpatched file).
 */
export const withPatchedTree = async <T>(
  spec: Omit<TreeSpec, 'tree'>,
  where: { readonly parent: string; readonly prefix: string },
  use: (tree: string) => Promise<T>,
): Promise<T> => {
  mkdirSync(where.parent, { recursive: true });
  const tree = mkdtempSync(join(where.parent, where.prefix));
  sweepStale(where.parent, where.prefix, tree);
  try {
    patchTree({ ...spec, tree });
    return await use(tree);
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
};

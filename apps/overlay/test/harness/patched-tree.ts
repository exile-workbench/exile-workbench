// The patched vendor trees of the patch tests (S6 R1, R2): applyPatches copies vendor/<name> at its checked-out pin to a temp folder and applies patches/<name>/*.patch in name order.
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runGit } from '../../build/fake-vendor.ts';

type Vendor = 'apt' | 'ee2';

const repoRoot = (): string => fileURLToPath(new URL('../../../../', import.meta.url));

/** The patch files of a vendor in apply order: ordinal by name, as build-vendor.mjs applies them. */
const patchesOf = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith('.patch'))
        .sort((a, b) => (a < b ? -1 : 1))
    : [];

/** The patches to apply: all, or the named ones in apply order; a name with no file throws, so a typo never tests the stock tree. */
const selected = (all: readonly string[], only: readonly string[] | undefined): string[] => {
  if (only === undefined) {
    return [...all];
  }
  const missing = only.filter((name) => !all.includes(name));
  if (missing.length > 0) {
    throw new Error(`patched tree: no patch file ${missing.join(', ')}`);
  }
  return all.filter((name) => only.includes(name));
};

/** The patch file names of a vendor in apply order. */
export const patchNames = (vendor: Vendor): string[] =>
  patchesOf(join(repoRoot(), 'patches', vendor));

/** Applies the named patches of a vendor, in apply order, onto a tree applyPatches made; a name with no file throws. */
export const applyOnto = (tree: string, vendor: Vendor, only: readonly string[]): void => {
  const patchDir = join(repoRoot(), 'patches', vendor);
  for (const name of selected(patchesOf(patchDir), only)) {
    runGit(tree, ['apply', join(patchDir, name)]);
  }
};

/** Copies vendor/<vendor> (no .git, no node_modules) to a new temp folder, applies its patches (all, or `only` by file name) and answers the folder; the caller removes it. */
export const applyPatches = async (vendor: Vendor, only?: readonly string[]): Promise<string> => {
  const root = repoRoot();
  const source = join(root, 'vendor', vendor);
  if (!existsSync(join(source, '.git'))) {
    throw new Error(
      `patched tree: vendor/${vendor} is not checked out (git submodule update --init)`,
    );
  }
  const patches = selected(patchNames(vendor), only);
  const tree = mkdtempSync(join(tmpdir(), `ew-${vendor}-tree-`));
  await cp(source, tree, {
    recursive: true,
    filter: (path) => !['.git', 'node_modules'].includes(basename(path)),
  });
  // Its own repo, so git apply takes paths from the tree's top whatever folder holds the temp dir.
  runGit(tree, ['init', '-q']);
  applyOnto(tree, vendor, patches);
  return tree;
};

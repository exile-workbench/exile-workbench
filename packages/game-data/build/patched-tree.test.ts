// @layer module. S6 R14 amendment (11.12.2026), review W1: each build patches its own tree folder, so two builds at once
// never bundle from a tree the other emptied; the folder goes after the build, also on a failure, and a crashed run's
// leftover older than an hour is swept.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { withPatchedTree } from './patched-tree.ts';

const PATCH = 'diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n+new\n';
const HOUR_MS = 60 * 60 * 1000;

/** A vendor folder holding a.txt "old", a patch dir whose one patch makes it "new", and the parent the trees go to. */
const planted = (roots: string[]) => {
  const root = mkdtempSync(join(tmpdir(), 'ew-patched-tree-'));
  roots.push(root);
  mkdirSync(join(root, 'vendor'));
  writeFileSync(join(root, 'vendor', 'a.txt'), 'old\n');
  mkdirSync(join(root, 'patches'));
  writeFileSync(join(root, 'patches', '0001-new.patch'), PATCH);
  const parent = join(root, 'generated');
  const spec = {
    source: join(root, 'vendor'),
    patchDir: join(root, 'patches'),
    patches: ['0001-new.patch'],
    vendor: 'x',
    pin: 'p',
    fail: (_code: 1 | 2, message: string) => new Error(message),
  };
  return { parent, spec };
};

describe('withPatchedTree', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('two builds started together each read the patched file from a tree of their own, and both trees are gone after', async () => {
    const { parent, spec } = planted(roots);
    const where = { parent, prefix: 'x-tree-' };
    let release: () => void = () => undefined;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const seen: string[] = [];
    const build = withPatchedTree(spec, where, async (tree) => {
      seen.push(tree);
      await barrier;
      return readFileSync(join(tree, 'a.txt'), 'utf8');
    });
    const other = withPatchedTree(spec, where, async (tree) => {
      seen.push(tree);
      release();
      await barrier;
      return readFileSync(join(tree, 'a.txt'), 'utf8');
    });

    expect(await Promise.all([build, other])).toEqual(['new\n', 'new\n']);
    expect(new Set(seen).size).toBe(2);
    expect(readdirSync(parent)).toEqual([]);
  });

  it('a build that throws leaves no tree, and only a leftover older than an hour is swept', async () => {
    const { parent, spec } = planted(roots);
    mkdirSync(join(parent, 'x-tree-old'), { recursive: true });
    mkdirSync(join(parent, 'x-tree-fresh'));
    // The file system's clock, as the sweep reads it: no wall clock in the test.
    const nowMs = statSync(join(parent, 'x-tree-fresh')).mtimeMs;
    mkdirSync(join(parent, 'other-old'));
    const old = new Date(nowMs - 2 * HOUR_MS);
    utimesSync(join(parent, 'x-tree-old'), old, old);
    utimesSync(join(parent, 'other-old'), old, old);

    const failed = withPatchedTree(spec, { parent, prefix: 'x-tree-' }, async () =>
      Promise.reject(new Error('planted esbuild failure')),
    );

    await expect(failed).rejects.toThrow('planted esbuild failure');
    expect(readdirSync(parent).toSorted((a, b) => (a < b ? -1 : 1))).toEqual([
      'other-old',
      'x-tree-fresh',
    ]);
    expect(existsSync(join(parent, 'x-tree-old'))).toBe(false);
  });
});

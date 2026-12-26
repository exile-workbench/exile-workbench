// @layer e2e. Real esbuild builds of APT from temp repo copies, about 20 s (D-S23X-10). S23 AC3 (R4, R5): the APT core bundle is rebuilt only when its key changes, patches its own copy of
// vendor/apt on a repo with no .build folder, exits 2 without vendor/apt and 1 naming a patch that does not apply, and a build
// that failed after its data was written rebuilds once its input is reverted (W9). Each test that changes a tree owns its copy.
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AptBundleError, aptCoreKey, ensureAptCoreBundle } from './ensure-apt-bundle.ts';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const NODE_MODULES = join(REPO, 'packages', 'game-data', 'node_modules');

/** A temp repo with only what the step reads: vendor/apt (its git link kept), patches/apt, game-data's build/. */
const tempRepo = ({ withApt }: { readonly withApt: boolean }): string => {
  const root = mkdtempSync(join(tmpdir(), 'ew-apt-bundle-'));
  if (withApt) {
    cpSync(join(REPO, 'vendor', 'apt'), join(root, 'vendor', 'apt'), {
      recursive: true,
      filter: (path) => basename(path) !== 'node_modules',
    });
    // A main checkout links vendor/apt with a relative gitdir that resolves only from the repo; a worktree's is absolute.
    const link = join(REPO, 'vendor', 'apt', '.git');
    const gitDir = statSync(link).isFile()
      ? /^gitdir: (.+)$/m.exec(readFileSync(link, 'utf8'))?.[1]?.trim()
      : undefined;
    if (gitDir !== undefined) {
      // Windows refuses to truncate a hidden file (the copied .git keeps its attribute): replace it.
      rmSync(join(root, 'vendor', 'apt', '.git'), { force: true });
      writeFileSync(
        join(root, 'vendor', 'apt', '.git'),
        `gitdir: ${resolve(REPO, 'vendor', 'apt', gitDir)}\n`,
      );
    }
  }
  cpSync(join(REPO, 'patches', 'apt'), join(root, 'patches', 'apt'), { recursive: true });
  cpSync(
    join(REPO, 'packages', 'game-data', 'build'),
    join(root, 'packages', 'game-data', 'build'),
    {
      recursive: true,
    },
  );
  // APT's own index writer imports its one package from the copy: a byte copy of the installed one beside it.
  const fnv1a = join('@sindresorhus', 'fnv1a');
  cpSync(
    realpathSync(join(NODE_MODULES, fnv1a)),
    join(root, 'packages', 'game-data', 'node_modules', fnv1a),
    {
      recursive: true,
    },
  );
  return root;
};

const bundleOf = (root: string): string =>
  join(root, 'packages', 'game-data', 'generated', 'apt', 'apt-core.mjs');

const build = async (root: string): Promise<number> => {
  await ensureAptCoreBundle({ root, nodeModules: NODE_MODULES });
  return statSync(bundleOf(root)).mtimeMs;
};

const refusalOf = async (root: string): Promise<{ code: number; message: string } | null> => {
  try {
    await ensureAptCoreBundle({ root, nodeModules: NODE_MODULES });
    return null;
  } catch (error: unknown) {
    return error instanceof AptBundleError ? { code: error.code, message: error.message } : null;
  }
};

const PRICES_STUB = join('packages', 'game-data', 'build', 'stubs-apt', 'prices.ts');

describe('ensureAptCoreBundle', () => {
  const roots: string[] = [];
  const held = { base: '', firstMtime: 0 };

  /** A copy of the built base repo that one test may change: the base stays as beforeAll left it. */
  const copyOfBase = (): string => {
    const copy = mkdtempSync(join(tmpdir(), 'ew-apt-bundle-'));
    roots.push(copy);
    cpSync(held.base, copy, { recursive: true, preserveTimestamps: true });
    return copy;
  };

  beforeAll(async () => {
    held.base = tempRepo({ withApt: true });
    roots.push(held.base);
    held.firstMtime = await build(held.base);
  }, 60_000);

  afterAll(() => {
    for (const dir of roots) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a temp repo copy with no .build folder builds and creates no .build', () => {
    expect([existsSync(bundleOf(held.base)), existsSync(join(held.base, '.build'))]).toEqual([
      true,
      false,
    ]);
  });

  it('a second run on an unchanged tree keeps the file mtime', async () => {
    expect(await build(held.base)).toBe(held.firstMtime);
  });

  // The key alone decides a rebuild, and the last test builds on a tree with no key.
  it('a changed stub table and a changed apt patch each change the key', () => {
    const root = tempRepo({ withApt: false });
    roots.push(root);
    // Of vendor/apt the key reads the commit alone.
    mkdirSync(join(root, 'vendor', 'apt'), { recursive: true });
    writeFileSync(join(root, 'vendor', 'apt', '.git'), 'gitdir: ../git\n');
    mkdirSync(join(root, 'vendor', 'git'));
    writeFileSync(join(root, 'vendor', 'git', 'HEAD'), `${'a'.repeat(40)}\n`);
    const first = aptCoreKey(root);
    expect(aptCoreKey(root)).toBe(first);

    appendFileSync(join(root, PRICES_STUB), '\n');
    const second = aptCoreKey(root);
    appendFileSync(join(root, 'patches', 'apt', '0006-tray-launcher.patch'), '\n');
    expect(new Set([first, second, aptCoreKey(root)]).size).toBe(3);
  });

  it('another key than the one of the last build rebuilds', async () => {
    const root = copyOfBase();
    const before = statSync(bundleOf(root)).mtimeMs;
    appendFileSync(join(root, PRICES_STUB), '\n');
    expect(await build(root)).not.toBe(before);
  }, 60_000);

  it('a planted patch that does not apply exits 1 naming it', async () => {
    const root = copyOfBase();
    writeFileSync(
      join(root, 'patches', 'apt', '0099-planted.patch'),
      [
        'diff --git a/main/src/nowhere.ts b/main/src/nowhere.ts',
        '--- a/main/src/nowhere.ts',
        '+++ b/main/src/nowhere.ts',
        '@@ -1 +1 @@',
        '-a line no file holds',
        '+another',
        '',
      ].join('\n'),
    );
    const refused = await refusalOf(root);
    expect(refused?.code).toBe(1);
    expect(refused?.message).toContain('patches/apt/0099-planted.patch');
  }, 60_000);

  it('a build that fails in esbuild after its data was written, then reverted to the old input, rebuilds', async () => {
    const root = copyOfBase();
    // The injected globals file is in every bundle's graph: a syntax error there fails esbuild after data/ is written.
    const stub = join(root, 'packages', 'game-data', 'build', 'inject-globals.ts');
    const original = readFileSync(stub, 'utf8');
    const before = statSync(bundleOf(root)).mtimeMs;
    writeFileSync(stub, `${original}\nexport const planted = ;\n`);
    // esbuild's own error, not an AptBundleError: the step's patch and index steps passed.
    await expect(ensureAptCoreBundle({ root, nodeModules: NODE_MODULES })).rejects.toThrow(
      /Unexpected/,
    );
    writeFileSync(stub, original);
    const after = await build(root);

    expect(after).not.toBe(before);
  }, 60_000);

  it('an absent vendor/apt exits 2 naming it', async () => {
    const bare = tempRepo({ withApt: false });
    roots.push(bare);
    mkdirSync(join(bare, 'vendor'), { recursive: true });
    const refused = await refusalOf(bare);
    expect(refused?.code).toBe(2);
    expect(refused?.message).toContain('vendor/apt');
  });
});

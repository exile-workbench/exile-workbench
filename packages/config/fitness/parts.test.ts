// @layer unit. The parts with a repository of their own: their lists name what is here, and their versions are this tree's.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoText } from './config-homes.ts';
import { repoRoot } from './cruise.ts';
import { repoFiles } from './test-files-colocated.ts';
import {
  installsOf,
  licenceDrift,
  missingPaths,
  npmOf,
  partDrift,
  partsOf,
  repositoryDrift,
  type Installs,
} from './parts.ts';

describe('fitness: the parts of this tree', () => {
  const root = repoRoot();
  const files = repoFiles(root);
  const { listed, folders, installed } = partsOf(files);

  it('each has a list and a folder', () => {
    expect(listed).toContain('exile-workbench-extension');
    expect(new Set(folders)).toEqual(new Set(listed));
  });

  it('no list names a path that is gone', () => {
    expect(listed.flatMap((part) => missingPaths({ root, files }, part))).toEqual([]);
  });

  it('each names a repository of its own, the one of its package.json', () => {
    expect(repositoryDrift(root, listed)).toEqual([]);
  });

  it('each names the npm packages it holds with their licences', () => {
    expect(
      installed.flatMap((part) =>
        licenceDrift(part, npmOf(root, part), repoText(root)(`parts/${part}/THIRD_PARTY.md`)),
      ),
    ).toEqual([]);
  });

  it('each installs the versions this tree does', () => {
    const tree = installsOf(root);

    expect(installed).toContain('exile-workbench-extension');
    expect(
      installed.flatMap((part) => partDrift(part, installsOf(join(root, 'parts', part)), tree)),
    ).toEqual([]);
  });
});

describe('licenceDrift', () => {
  it('names a package with no row, one under another licence and one that is not in the build', () => {
    const text =
      '| [`pino`](https://www.npmjs.com/package/pino), `gone` | MIT |\n| [zod](z) | ISC |\n';
    const held = ['pino', 'zod', 'koffi'].map((name) => ({ name, licence: 'MIT' }));

    expect(licenceDrift('tool', held, text)).toEqual([
      'parts/tool/THIRD_PARTY.md: no row names zod with MIT. Fix: add it',
      'parts/tool/THIRD_PARTY.md: no row names koffi with MIT. Fix: add it',
      'parts/tool/THIRD_PARTY.md: gone is not in the build. Fix: drop it',
    ]);
  });
});

describe('partDrift', () => {
  const lock = (zod: string, specifiers: readonly string[]): string =>
    [
      // pnpm writes two documents: the first is about pnpm itself, under the same keys.
      'importers:',
      '',
      '  .:',
      '    packageManagerDependencies:',
      '      pnpm:',
      '        specifier: 12.10.1',
      '',
      'packages:',
      '',
      '  pnpm@12.10.1:',
      '    resolution: {}',
      '',
      '---',
      'importers:',
      '',
      '  apps/ext:',
      '    dependencies:',
      ...specifiers.flatMap((name) => [`      ${name}:`, "        specifier: 'catalog:'"]),
      '',
      'packages:',
      '',
      `  zod@${zod}:`,
      '    resolution: {}',
      '',
      'snapshots:',
      '',
    ].join('\n');
  const installs = (zod: string, specifiers: readonly string[]): Installs => ({
    packages: [
      {
        path: 'package.json',
        deps: { typescript: '7.0.2' },
        engines: { node: '>=24 <25' },
        packageManager: 'pnpm@12.10.1',
        version: '0.1.0',
      },
    ],
    workspace: { catalog: { zod }, catalogs: {}, overrides: {} },
    lock: lock(zod, specifiers),
  });

  it('names nothing where both are the same', () => {
    expect(partDrift('tool', installs('4.6.7', ['zod']), installs('4.6.7', ['zod']))).toEqual([]);
  });

  it('a version moved in this tree is named with the one to write and the command after it', () => {
    expect(partDrift('tool', installs('4.6.7', ['zod']), installs('4.7.0', ['zod']))).toEqual([
      'parts/tool/pnpm-workspace.yaml: zod is 4.6.7, this tree has 4.7.0. Fix: write 4.7.0, then node scripts/parts/relock.mjs tool',
      'parts/tool/pnpm-lock.yaml: zod@4.6.7 differs from pnpm-lock.yaml of this tree. Fix: node scripts/parts/relock.mjs tool',
    ]);
  });

  it('a dependency a shared package gained here is named', () => {
    expect(
      partDrift('tool', installs('4.6.7', ['zod']), installs('4.6.7', ['zod', 'wxt'])),
    ).toEqual([
      "parts/tool/pnpm-lock.yaml: apps/ext wxt 'catalog:' differs from pnpm-lock.yaml of this tree. Fix: node scripts/parts/relock.mjs tool",
    ]);
  });

  it('a part of another version than this tree is named: what it builds shows it', () => {
    const tree = installs('4.6.7', ['zod']);
    const [first] = tree.packages;
    const moved = {
      ...tree,
      packages: first === undefined ? [] : [{ ...first, version: '0.2.0' }],
    };

    expect(partDrift('tool', tree, moved)).toEqual([
      'parts/tool/package.json: version is 0.1.0, this tree has 0.2.0. Fix: write 0.2.0, then node scripts/parts/relock.mjs tool',
    ]);
  });

  it('a newer Node or pnpm here is named', () => {
    const tree = installs('4.6.7', ['zod']);
    const [first] = tree.packages;
    const moved = {
      ...tree,
      packages: first === undefined ? [] : [{ ...first, packageManager: 'pnpm@13.0.0' }],
    };

    expect(partDrift('tool', tree, moved)).toEqual([
      'parts/tool/package.json: packageManager is pnpm@12.10.1, this tree has pnpm@13.0.0. Fix: write pnpm@13.0.0, then node scripts/parts/relock.mjs tool',
    ]);
  });
});

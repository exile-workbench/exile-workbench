// @layer module. R20, TS-TOOL-9 and TS-TOOL-10: dependencies are exact and shared ones come from the catalog, Node and pnpm are pinned, read from package.json data of planted trees.
// eslint-disable-next-line no-restricted-imports -- the planted tree is written to a temp folder
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot, tree } from './cruise.ts';
import { pinViolations, readPackages, readWorkspace, toolchainViolations } from './toolchain.ts';

const violations = (name: string): readonly string[] =>
  pinViolations(readPackages(tree(name)), readWorkspace(tree(name)));

describe('the repo itself', () => {
  it('has exact pins, shared versions in the catalog, and Node and pnpm pinned, every package read', () => {
    const packages = readPackages(repoRoot());

    expect(packages.length).toBeGreaterThan(5);
    expect(pinViolations(packages, readWorkspace(repoRoot()))).toEqual([]);
    expect(toolchainViolations(packages.find((p) => p.path === 'package.json'))).toEqual([]);
  });
});

describe('fitness: dependencies are exact and shared ones are in the catalog', () => {
  it('a tree of exact pins, catalog entries and workspace links passes, every package read', () => {
    expect(readPackages(tree('pins-clean')).map((p) => p.path)).toEqual([
      'package.json',
      'packages/a/package.json',
      'packages/b/package.json',
    ]);
    expect(violations('pins-clean')).toEqual([]);
  });

  it('a range, a tag, a name two packages share outside the catalog and an inexact override are each named', () => {
    expect(violations('pins-bad')).toEqual([
      'inexact: package.json eslint ^10.0.0',
      'inexact: packages/a/package.json left-pad latest',
      'inexact: pnpm-workspace.yaml @scope/old npm:typescript@~6.0.3',
      'not-in-catalog: shared-lib 1.0.0 in packages/a/package.json, packages/b/package.json',
    ]);
  });
});

// A planted tree with a named catalog and the nested Hub package, written to a temp folder.
const plantCatalogs = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'ew-pins-catalogs-'));
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  write(
    'pnpm-workspace.yaml',
    [
      'packages:',
      '  - apps/*',
      '  - apps/daemon/hub',
      '',
      'catalog:',
      '  vite: 8.3.5',
      '',
      'catalogs:',
      '  hub:',
      '    vue: 3.5.44',
      "    'reka-ui': 2.11.0",
      '',
    ].join('\n'),
  );
  write('package.json', JSON.stringify({ name: 'root', devDependencies: { vite: 'catalog:' } }));
  write('apps/daemon/package.json', JSON.stringify({ name: 'daemon' }));
  write(
    'apps/daemon/hub/package.json',
    JSON.stringify({
      name: 'hub',
      dependencies: { vue: 'catalog:hub', 'reka-ui': 'catalog:hub', other: 'catalog:nope' },
    }),
  );
  write(
    'apps/web/package.json',
    JSON.stringify({ name: 'web', dependencies: { vue: 'catalog:hub' } }),
  );
  return root;
};

describe('TS-TOOL-9', () => {
  it('accepts catalog:<name> for a catalog pnpm-workspace.yaml declares under catalogs, refuses catalog:<name> for an undeclared one, and reads apps/daemon/hub/package.json', () => {
    const root = plantCatalogs();
    try {
      const packages = readPackages(root);
      const workspace = readWorkspace(root);

      expect(packages.map((p) => p.path)).toEqual([
        'package.json',
        'apps/daemon/package.json',
        'apps/web/package.json',
        'apps/daemon/hub/package.json',
      ]);
      expect(workspace.catalogs).toEqual({ hub: { vue: '3.5.44', 'reka-ui': '2.11.0' } });
      expect(pinViolations(packages, workspace)).toEqual([
        'inexact: apps/daemon/hub/package.json other catalog:nope',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('fitness: Node and pnpm are pinned', () => {
  it('a root with engines.node 24 and a pnpm packageManager passes', () => {
    const root = readPackages(tree('pins-clean')).find((p) => p.path === 'package.json');

    expect(root?.packageManager).toBe('pnpm@12.10.1');
    expect(toolchainViolations(root)).toEqual([]);
  });

  it('a root with neither field names both', () => {
    const root = readPackages(tree('pins-bad')).find((p) => p.path === 'package.json');

    expect(toolchainViolations(root)).toEqual([
      'engines.node does not name Node 24',
      'packageManager does not pin pnpm@<version>',
    ]);
  });
});

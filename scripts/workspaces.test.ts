// @layer unit. ADR-0008: who depends on whom, by the package.json files alone, and that what cannot be read is no empty graph.
import { describe, expect, it } from 'vitest';
import { affectedWorkspaces, linked, memberGlobs } from './workspaces.mjs';

const graph = (manifests: Readonly<Record<string, object>>) =>
  linked(new Map(Object.entries(manifests).map(([dir, json]) => [dir, JSON.stringify(json)])));
const affected = (manifests: Readonly<Record<string, object>>, file: string) =>
  affectedWorkspaces(graph(manifests), { full: false, touched: [file] }).map((w) => w.dir);

describe('the packages that depend on a changed one', () => {
  it('are found through others, and those it depends on itself are not', () => {
    const chain = {
      'apps/c': { name: '@x/c', dependencies: { '@x/b': 'workspace:*' } },
      'packages/a': { name: '@x/a' },
      'packages/b': { name: '@x/b', dependencies: { '@x/a': 'workspace:*' } },
    };

    expect(affected(chain, 'packages/a/src/a.ts')).toEqual(['apps/c', 'packages/a', 'packages/b']);
    expect(affected(chain, 'packages/b/src/b.ts')).toEqual(['apps/c', 'packages/b']);
  });

  it.each([
    { how: 'devDependencies alone', fields: { devDependencies: { '@x/a': 'workspace:*' } } },
    { how: 'peerDependencies', fields: { peerDependencies: { '@x/a': 'workspace:^' } } },
    { how: 'optionalDependencies', fields: { optionalDependencies: { '@x/a': 'workspace:*' } } },
    { how: 'another name', fields: { dependencies: { kit: 'workspace:@x/a@*' } } },
    { how: 'a workspace path', fields: { dependencies: { kit: 'workspace:../a' } } },
    { how: 'a link', fields: { dependencies: { kit: 'link:../../packages/a' } } },
    { how: 'a link with a slash at its end', fields: { dependencies: { kit: 'link:../a/' } } },
    { how: 'a plain version', fields: { dependencies: { '@x/a': '^1.0.0' } } },
  ])('are found by $how', ({ fields }) => {
    const pair = { 'packages/a': { name: '@x/a' }, 'packages/b': { name: '@x/b', ...fields } };

    expect(affected(pair, 'packages/a/src/a.ts')).toEqual(['packages/a', 'packages/b']);
  });
});

describe('a graph that cannot be read', () => {
  it.each([
    { what: 'no JSON', text: '{ not json', says: 'tools/t/package.json is not readable JSON' },
    { what: 'an empty file', text: '', says: 'tools/t/package.json is not readable JSON' },
    { what: 'no name', text: '{}', says: 'tools/t/package.json has no name' },
  ])('a package.json with $what throws', ({ text, says }) => {
    expect(() => linked(new Map([['tools/t', text]]))).toThrow(says);
  });

  it.each([
    { what: 'the name', spec: { '@x/old': 'workspace:*' } },
    { what: 'the name behind another one', spec: { '@x/a': 'workspace:@x/old@*' } },
    { what: 'the folder', spec: { '@x/a': 'workspace:../../packages/old' } },
  ])('a workspace dependency on $what of no package throws', ({ spec }) => {
    const manifests = {
      'packages/a': { name: '@x/a' },
      'tools/t': { name: '@x/t', devDependencies: spec },
    };

    expect(() => graph(manifests)).toThrow(
      `tools/t/package.json depends on ${Object.keys(spec).join('')} (${Object.values(spec).join('')}), which is no workspace package`,
    );
  });

  it('the members are the ones pnpm-workspace.yaml names, a nested one too, and a form not known throws', () => {
    const yaml =
      "packages:\n  - apps/*\n  # why\n  - 'apps/daemon/hub'\n\n# next\ncatalog:\n  a: 1\n";

    expect(memberGlobs(yaml)).toEqual(['apps/*', 'apps/daemon/hub']);
    expect(() => memberGlobs('catalog:\n  a: 1\n')).toThrow('names no packages');
    expect(() => memberGlobs("packages:\n  - apps/*\n  - '!apps/old'\n")).toThrow('!apps/old');
    expect(() => memberGlobs('packages:\n  - apps/**\n')).toThrow('apps/**');
  });
});

// @layer unit. S9 R32, AC43: the store's run-time dependency list names only better-sqlite3, kysely, zod and workspace packages.
import { describe, expect, it } from 'vitest';
import manifest from '../package.json' with { type: 'json' };

type Manifest = { readonly dependencies?: Readonly<Record<string, string>> };

// S18 R28: @duckdb/node-api is a store dependency, imported only under src/duckdb/** behind the ./duckdb subpath.
const ALLOWED: readonly string[] = ['@duckdb/node-api', 'better-sqlite3', 'kysely', 'zod'] as const;

// The run-time dependencies outside the allowed list and the workspace packages, empty when the contract holds.
const checkStoreDeps = (pkg: Manifest): readonly string[] =>
  Object.entries(pkg.dependencies ?? {})
    .filter(([name, version]) => !ALLOWED.includes(name) && !version.startsWith('workspace:'))
    .map(([name]) => name);

describe('store dependencies', () => {
  it('the run-time dependency list names only better-sqlite3, kysely, zod and workspace packages', () => {
    expect(checkStoreDeps(manifest)).toEqual([]);
    const withPg: Manifest = {
      ...manifest,
      dependencies: { ...manifest.dependencies, pg: '8.0.0' },
    };
    expect(checkStoreDeps(withPg)).toEqual(['pg']);
  });
});

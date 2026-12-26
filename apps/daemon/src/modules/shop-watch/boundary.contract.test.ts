// @layer unit. S12a AC35: the shop-watch module reaches the database and the network only through the store and trade
// packages: no runtime file of the folder imports better-sqlite3, kysely, node:http, node:https or undici.
import { readdirSync, readFileSync } from 'node:fs'; // eslint-disable-line no-restricted-imports, local/unit-layer-io -- a read only, AC35 scans the module's own sources, sources are no fixtures for readFixture
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const REFUSED: readonly string[] = [
  'better-sqlite3',
  'kysely',
  'node:http',
  'node:https',
  'http',
  'https',
  'undici',
] as const;
// Prettier writes one space after `from` and `import`, so the forms are fixed strings (the workers scan's pattern).
const SPECIFIER =
  /\b(?:from |import )['"]([^'"]+)['"]|\b(?:import|getBuiltinModule)\(['"`]([^'"`]+)['"`]/g;

const refusedImports = (source: string): readonly string[] =>
  [...source.matchAll(SPECIFIER)]
    .map((m) => m[1] ?? m[2] ?? '')
    .filter((spec) => REFUSED.some((name) => spec === name || spec.startsWith(`${name}/`)));

const moduleDir = import.meta.dirname;

const isRuntimeSource = (rel: string): boolean =>
  /\.[mc]?[jt]s$/.test(rel) && !/\.test\.[mc]?[jt]s$/.test(rel);

describe('shop-watch boundary', () => {
  it('no file of the module imports better-sqlite3, kysely, node:http, node:https or undici', () => {
    const files = readdirSync(moduleDir, { recursive: true, encoding: 'utf8' }).filter(
      isRuntimeSource,
    );
    expect(files).toEqual(expect.arrayContaining(['index.ts', 'walk.ts', 'scripted-market.ts']));
    const refused = files.flatMap((rel) =>
      refusedImports(readFileSync(join(moduleDir, rel), 'utf8')).map((spec) => `${rel}: ${spec}`),
    );
    expect(refused).toEqual([]);

    const probe =
      "import Database from 'better-sqlite3';\nimport { sql } from 'kysely';\nawait import('node:https');\nimport { request } from 'undici';\nimport { z } from 'zod';\nimport { request as r } from 'node:http';";
    expect(refusedImports(probe)).toEqual([
      'better-sqlite3',
      'kysely',
      'node:https',
      'undici',
      'node:http',
    ]);
  });
});

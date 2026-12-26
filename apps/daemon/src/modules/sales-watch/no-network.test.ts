// @layer unit. S12c AC25 (CR8): no S12c file reaches GGG. No file of the module, the S12c store folder or the history
// call imports a transport factory, node:http, node:https or undici, and the module's tests build no real transport.
// lift-verified 2026-10-31 no-restricted-imports and local/unit-layer-io fire on node:fs without it
import { readdirSync, readFileSync } from 'node:fs'; // eslint-disable-line no-restricted-imports, local/unit-layer-io -- a read only, AC25 scans S12c's own sources, sources are no fixtures for readFixture
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const REFUSED_SPECIFIERS: readonly string[] = [
  'node:http',
  'node:https',
  'http',
  'https',
  'undici',
] as const;
const REFUSED_NAMES = /\b(createOwnTransport|createNinjaTransport|createGlobalHttp)\b/g;
// Prettier writes one space after `from` and `import`, so the forms are fixed strings (the shop-watch scan's pattern).
const SPECIFIER =
  /\b(?:from |import )['"]([^'"]+)['"]|\b(?:import|getBuiltinModule)\(['"`]([^'"`]+)['"`]/g;

const refusedIn = (source: string): readonly string[] => [
  ...[...source.matchAll(SPECIFIER)]
    .map((m) => m[1] ?? m[2] ?? '')
    .filter((spec) => REFUSED_SPECIFIERS.some((n) => spec === n || spec.startsWith(`${n}/`))),
  ...[...source.matchAll(REFUSED_NAMES)].map((m) => m[1] ?? ''),
];

const moduleDir = import.meta.dirname;
const repo = join(moduleDir, '..', '..', '..', '..', '..');
const storeDir = join(repo, 'packages', 'store', 'src', 'sales-watch');
const historyFiles = ['history.ts', 'history.test.ts'].map((f) =>
  join(repo, 'packages', 'trade', 'src', 'client', f),
);

const tsIn = (dir: string): string[] =>
  readdirSync(dir, { encoding: 'utf8' })
    .filter((rel) => rel.endsWith('.ts'))
    .map((rel) => join(dir, rel));

describe('sales-watch tests', () => {
  it('no file of the module or the S12c store and client files imports a transport factory, node:http, node:https or undici, and the module test builds trade2 from the fake client', () => {
    const files = [...tsIn(moduleDir), ...tsIn(storeDir), ...historyFiles];
    expect(files.length).toBeGreaterThan(20);
    const refused = files.flatMap((file) =>
      refusedIn(readFileSync(file, 'utf8'))
        .filter(() => !file.endsWith('no-network.test.ts'))
        .map((spec) => `${file}: ${spec}`),
    );
    expect(refused).toEqual([]);
    // The tick test answers through a hand-built history fake: it builds no trade2 client.
    expect(readFileSync(join(moduleDir, 'tick.test.ts'), 'utf8')).not.toMatch(/createTrade2Client/);

    const probe =
      "import { request } from 'undici';\nawait import('node:https');\nconst t = createOwnTransport({});\nimport { z } from 'zod';";
    expect(refusedIn(probe)).toEqual(['undici', 'node:https', 'createOwnTransport']);
  });
});

// @layer e2e. S21 R1, AC1: the package's name, its vue peer at the default catalog, exactly R1's subpath exports, and
// every one of its test files in the overlay-vue vitest project or its unit twin, as `vitest list` (the gate's own selection read) places it.
// e2e: the placement is vitest's own resolution of the repo config's projects, read from a second vitest process
// (a process start and a full config load), never a copy of its glob matching.
import { loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';
import { parseJsonText } from '@exile-workbench/contracts';
// eslint-disable-next-line no-restricted-imports -- reads only: the manifest beside the test, no fixture for readFixture
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import type {
  DoorFetch,
  PanelHost,
  PanelItem,
  PriceGameAdapter,
  ProgressEvent,
} from './adapter.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const PACKAGE = join(import.meta.dirname, '..');
const VITEST = join(ROOT, 'node_modules', 'vitest', 'vitest.mjs');
// Hang guards on real work, scaled by the gate's load factor: Node kills a listing still running at
// LIST_MAX_MS, so it fails with its own message before the test's bound.
const LIST_MAX_MS = loadScaledMs(45_000);
const TEST_TIMEOUT_MS = loadScaledMs(60_000);

const ManifestSchema = z.looseObject({
  name: z.string(),
  exports: z.record(z.string(), z.string()),
  peerDependencies: z.record(z.string(), z.string()),
});

const ListedSchema = z.array(z.looseObject({ file: z.string(), projectName: z.string() }));

const jsonOf = <T>(text: string, schema: z.ZodType<T>): T => {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    throw new Error(`not JSON: ${parsed.error}`);
  }
  return schema.parse(parsed.value);
};

const testFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return testFiles(path);
    }
    return entry.name.endsWith('.test.ts') ? [relative(ROOT, path).replaceAll('\\', '/')] : [];
  });

/** `vitest list` over the package: each test file and the project it runs in. */
const listed = async (): Promise<Map<string, string>> => {
  const child = spawnTracked(
    process.execPath,
    [VITEST, 'list', 'packages/price-panel', '--filesOnly', '--json'],
    {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: LIST_MAX_MS,
      killSignal: 'SIGKILL',
    },
  );
  const out = { stdout: '', stderr: '' };
  child.stdout?.on('data', (chunk: Buffer) => {
    out.stdout += chunk.toString('utf8');
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    out.stderr += chunk.toString('utf8');
  });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  expect(
    child.signalCode,
    `vitest list did not exit within ${String(LIST_MAX_MS)} ms:\n${out.stderr}`,
  ).toBeNull();
  expect(code, `vitest list exited ${String(code)}:\n${out.stderr}`).toBe(0);
  const root = `${ROOT.replaceAll('\\', '/')}/`;
  return new Map(
    jsonOf(out.stdout, ListedSchema).map((row) => [row.file.replace(root, ''), row.projectName]),
  );
};

describe('package shape', () => {
  it(
    'the name, vue as a default-catalog peer, exactly the R1 subpath exports, and every package test in the overlay-vue project or its unit twin',
    { timeout: TEST_TIMEOUT_MS },
    async () => {
      const manifest = jsonOf(readFileSync(join(PACKAGE, 'package.json'), 'utf8'), ManifestSchema);
      expect(manifest.name).toBe('@exile-workbench/price-panel');
      expect(manifest.peerDependencies).toEqual({ vue: 'catalog:' });
      expect(Object.keys(manifest.exports)).toEqual([
        './adapter',
        './PriceCheck.vue',
        './QuickPrice.vue',
        './limits',
        './panel-style',
        './screen-event',
        './ScreenLabels.vue',
        './auto-copy',
        './panel.css',
      ]);

      const files = testFiles(join(PACKAGE, 'src'));
      expect(files).toContain('packages/price-panel/src/package-shape.test.ts');
      const placed = await listed();
      expect(new Set(placed.keys())).toEqual(new Set(files));
      expect(new Set(placed.values())).toEqual(new Set(['overlay-vue', 'overlay-vue-unit']));

      // The seam's shape (spec "The adapter seam"): the members a game's mount supplies.
      expectTypeOf<keyof PriceGameAdapter>().toEqualTypeOf<
        'requestOf' | 'unitName' | 'converts' | 'host'
      >();
      expectTypeOf<PriceGameAdapter['requestOf']>().parameter(0).toEqualTypeOf<PanelItem>();
      expectTypeOf<PanelHost['fetch']>().toEqualTypeOf<DoorFetch>();
      expectTypeOf<keyof ProgressEvent>().toEqualTypeOf<'seq' | 'progress'>();
    },
  );
});

// @layer unit. S10 R26, AC26: workers depends on contracts alone at run time, and its source imports only contracts, four Node built-ins or its own files.
import { readdirSync, readFileSync } from 'node:fs'; // eslint-disable-line no-restricted-imports, local/unit-layer-io -- a read only, R26 scans the package's own sources, sources are no fixtures for readFixture
import { join } from 'node:path';
import { describe, expect, expectTypeOf, it } from 'vitest';
import manifest from '../package.json' with { type: 'json' };
import {
  createChildJob,
  createJobRegistry,
  createNodeSpawn,
  JobStateKeyRefused,
  STAND_DOWN_KEY,
} from './index.ts';
import type {
  ChildCommand,
  ChildSpec,
  InProcessSpec,
  JobHistoryPort,
  JobKind,
  JobRegistry,
  JobRow,
  JobRunDraft,
  JobStateApi,
  JobStatePort,
  M1JobSpec,
  M2Job,
  RunRequest,
  Spawn,
  StoppedBy,
  Trigger,
} from './index.ts';

const RUNTIME_DEPENDENCY = '@exile-workbench/contracts';
const BUILT_INS: readonly string[] = ['child_process', 'os', 'path', 'readline'] as const;
// Prettier writes one space after `from` and `import`, so the forms are fixed strings. A template literal can stand
// only in the call forms: a backtick after `from ` is prose in a comment (child.ts:53).
const SPECIFIER =
  /\b(?:from |import )['"]([^'"]+)['"]|\b(?:import|getBuiltinModule)\(['"`]([^'"`]+)['"`]/g;

const allowedSpecifier = (spec: string): boolean =>
  spec === RUNTIME_DEPENDENCY ||
  spec.startsWith('./') ||
  spec.startsWith('../') ||
  (spec.startsWith('node:') && BUILT_INS.includes(spec.slice('node:'.length)));

// Every specifier of a source that R26 refuses: static, side-effect, re-export, dynamic imports and process.getBuiltinModule.
const refusedImports = (source: string): readonly string[] =>
  [...source.matchAll(SPECIFIER)]
    .map((m) => m[1] ?? m[2] ?? '')
    .filter((spec) => !allowedSpecifier(spec));

const srcDir = import.meta.dirname;

// Any JS or TS module but a test: a later .mjs or .cts runtime file is scanned too.
const isRuntimeSource = (rel: string): boolean =>
  /\.[mc]?[jt]s$/.test(rel) && !/\.test\.[mc]?[jt]s$/.test(rel);

const runtimeSources = (): readonly string[] =>
  readdirSync(srcDir, { recursive: true, encoding: 'utf8' }).filter(isRuntimeSource);

describe('workers package', () => {
  it('its runtime dependencies name only @exile-workbench/contracts and every import of src is contracts, a node built-in among child_process, os, path and readline, or a relative file', () => {
    expect(Object.keys(manifest.dependencies)).toEqual([RUNTIME_DEPENDENCY]);

    const files = runtimeSources();
    expect(files).toContain('due.ts');
    const names = ['a.mjs', 'b.cts', 'c.js', 'd.ts', 'e.test.ts', 'f.test.mjs', 'g.json'];
    expect(names.filter(isRuntimeSource)).toEqual(['a.mjs', 'b.cts', 'c.js', 'd.ts']);
    const refused = files.flatMap((rel) =>
      refusedImports(readFileSync(join(srcDir, rel), 'utf8')).map((spec) => `${rel}: ${spec}`),
    );
    expect(refused).toEqual([]);

    const probe =
      "import 'node:fs';\nimport { x } from 'zod';\nexport { y } from 'node:fs/promises';\nawait import('kysely');\nimport { win32 } from 'node:path';\nawait import(`node:net`);\nprocess.getBuiltinModule('fs');";
    expect(refusedImports(probe)).toEqual([
      'node:fs',
      'zod',
      'node:fs/promises',
      'kysely',
      'node:net',
      'fs',
    ]);
  });

  it('the barrel exports the M2 job values and types the daemon wires', () => {
    expect([createChildJob, createJobRegistry, createNodeSpawn].map((f) => typeof f)).toEqual([
      'function',
      'function',
      'function',
    ]);
    expect(new JobStateKeyRefused('k')).toBeInstanceOf(Error);
    expect(STAND_DOWN_KEY).toBe('stand-down');

    expectTypeOf<JobKind>().toEqualTypeOf<'in-process' | 'child'>();
    expectTypeOf<Trigger>().toEqualTypeOf<'schedule' | 'catch-up' | 'run-now'>();
    expectTypeOf<StoppedBy>().toEqualTypeOf<'owner' | 'timeout' | 'shutdown' | 'game'>();
    expectTypeOf<JobStateApi>().toEqualTypeOf<JobStatePort>();
    expectTypeOf<InProcessSpec>().toExtend<M1JobSpec>();
    expectTypeOf<ChildSpec['kind']>().toEqualTypeOf<'child'>();
    expectTypeOf<M2Job['stop']>().returns.toEqualTypeOf<Promise<void>>();
    expectTypeOf<Spawn>().toBeFunction();
    expectTypeOf<RunRequest['kind']>().toEqualTypeOf<'started' | 'running' | 'refused'>();
    expectTypeOf<ChildCommand>().toBeObject();
    expectTypeOf<JobHistoryPort>().toBeObject();
    expectTypeOf<JobRegistry>().toBeObject();
    expectTypeOf<JobRow>().toBeObject();
    expectTypeOf<JobRunDraft>().toBeObject();
  });
});

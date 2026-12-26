// @layer module. TS-TEST-23: every test file that starts a process or a worker states a loadScaledMs bound, read from the repo and planted files.
import { describe, expect, it } from 'vitest';
import { repoRoot } from './cruise.ts';
import { everyFile } from './local-modules.ts';
import { PROCESS_EXEMPT, PROCESS_HELPERS, unboundedProcessTests } from './process-tests-bounded.ts';
import { repoFiles } from './test-files-colocated.ts';

const HELPERS = [
  { name: 'startThing', file: 'apps/x/test/thing.ts' },
  { name: 'startTwo', file: 'apps/x/test/two.ts' },
] as const;
const HELPER_FILE = {
  path: 'apps/x/test/thing.ts',
  text: "import { spawnTracked } from '@exile-workbench/config/testing';\nexport const startThing = () => spawnTracked('x', []);\n",
} as const;

describe('fitness: a test that starts a process states its wall-time bound (TS-TEST-23)', () => {
  it('every test file of the repo that starts a process or a worker states a loadScaledMs bound, every listed helper starts one', () => {
    const wanted = (path: string): boolean =>
      path.endsWith('.test.ts') || PROCESS_HELPERS.some((helper) => helper.file === path);
    // An exemption names a real test file: one gone from the tree would be read as no file at all.
    expect(PROCESS_EXEMPT.every((entry) => repoFiles(repoRoot()).includes(entry.file))).toBe(true);
    // The tree's test folders; under tools/ only those holding a test (tools/node holds the 94 MB node.exe).
    const tools = repoFiles(repoRoot())
      .filter((path) => path.startsWith('tools/') && wanted(path))
      .map((path) => path.split('/').slice(0, 2).join('/'));
    const files = everyFile(repoRoot(), [
      ...new Set(['apps', 'packages', 'scripts', ...tools]),
    ]).filter((file) => wanted(file.path));
    // A walk that found nothing would pass vacuously: a known process-starting test is among the files.
    expect(files.map((file) => file.path)).toEqual(
      expect.arrayContaining(['apps/overlay/build/brand-install.test.ts']),
    );
    expect(unboundedProcessTests(files, PROCESS_HELPERS, PROCESS_EXEMPT)).toEqual([]);
  });

  it('a node start, a new Worker and a listed helper with no bound are named; a stated bound, a member call, a comment, a string literal, an exempt file, a stale helper and a stale exemption are judged', () => {
    const files = [
      HELPER_FILE,
      // A helper that starts its process through another listed helper is no stale entry.
      { path: 'apps/x/test/two.ts', text: 'export const startTwo = () => startThing();\n' },
      {
        path: 'a/spawn.test.ts',
        text: "import { spawn } from 'node:child_process';\nspawn('x', []);\n",
      },
      { path: 'a/worker.test.ts', text: 'const w = new Worker(url);\n' },
      { path: 'a/helper.test.ts', text: 'it("x", async () => { await startThing(); });\n' },
      {
        path: 'a/bounded.test.ts',
        text: "const T = loadScaledMs(9000);\nit('x', () => { spawnTracked('x', []); }, T);\n",
      },
      { path: 'a/member.test.ts', text: 'port.spawn();\n/^a/u.exec(s);\n' },
      { path: 'a/comment.test.ts', text: '// spawnTracked( is named here only\nconst a = 1;\n' },
      {
        path: 'a/comment-bound.test.ts',
        text: "spawn('x', []);\n// loadScaledMs( in a comment states nothing\n",
      },
      { path: 'a/not-a-test.ts', text: "spawnTracked('x', []);\n" },
      { path: 'a/string-bound.test.ts', text: "spawn('x', []);\nconst s = 'loadScaledMs(1)';\n" },
      { path: 'a/string-start.test.ts', text: 'const s = `${x}spawn(y)`;\nconst t = "fork(z)";\n' },
      { path: 'a/exempt.test.ts', text: "spawn('x', []);\n" },
      { path: 'a/stale-exempt.test.ts', text: 'const a = 1;\n' },
    ];
    const fix =
      'starts a process or a worker and states no loadScaledMs bound anywhere in the file (the check proves at least one stated bound per file). Fix: give each test (or hook) that starts one a timeout of loadScaledMs(<about 3x its need under load>) from @exile-workbench/config/testing';

    expect(
      unboundedProcessTests(
        files,
        [...HELPERS, { name: 'gone', file: 'apps/x/test/none.ts' }],
        [
          { file: 'a/exempt.test.ts', reason: 'planted: 40 ms alone, 400 ms capped' },
          { file: 'a/stale-exempt.test.ts', reason: 'planted: starts nothing any more' },
        ],
      ),
    ).toEqual([
      `TS-TEST-23: a/spawn.test.ts ${fix}`,
      `TS-TEST-23: a/worker.test.ts ${fix}`,
      `TS-TEST-23: a/helper.test.ts ${fix}`,
      `TS-TEST-23: a/comment-bound.test.ts ${fix}`,
      `TS-TEST-23: a/string-bound.test.ts ${fix}`,
      'TS-TEST-23: PROCESS_HELPERS lists gone in apps/x/test/none.ts, which starts no process there. Fix: correct the file or delete the entry',
      'TS-TEST-23: PROCESS_EXEMPT lists a/stale-exempt.test.ts, which starts no process any more. Fix: delete the entry',
    ]);
  });
});

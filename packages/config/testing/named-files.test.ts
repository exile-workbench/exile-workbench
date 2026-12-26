// @layer module. ADR-0008: a vitest run of named files loads only their projects, and any other run loads every one, as a
// project left out in silence is a false green.
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { TestProjectInlineConfiguration } from 'vitest/config';
import { loadScaledMs } from './calibration.ts';
import { runChild } from './gate-fixture.ts';
import { namedFiles, oncePerRun, projectsHolding } from './named-files.ts';

const A = 'packages/a/src/a.test.ts';
const B = 'apps/b/b.test.ts';
const fileAt = (word: string): string | undefined =>
  [A, B].find((file) => file === word.replaceAll('\\', '/'));
const named = (line: string): readonly string[] | undefined => namedFiles(line.split(' '), fileAt);

describe('the files a command line names', () => {
  it.each([
    { line: `run ${A}`, files: [A] },
    { line: `run ${A} ${B} ${A}`, files: [A, B] },
    { line: String.raw`run packages\a\src\a.test.ts`, files: [A] },
    { line: `run ${A}:12`, files: [A] },
    { line: `run -t worth ${A} --reporter verbose --maxWorkers=2`, files: [A] },
    { line: `run --project !own-legs --project !native-tests ${B}`, files: [B] },
  ])('$line', ({ line, files }) => {
    expect(named(line)).toEqual(files);
  });

  it.each([
    { what: 'no file', line: 'run' },
    { what: 'a project alone', line: 'run --project !own-legs' },
    { what: 'a part of a path', line: 'run worth' },
    { what: 'a part of a path beside a file', line: `run ${A} worth` },
    { what: 'a file that is the value of a flag', line: `run --exclude ${A}` },
    { what: 'a file after a flag that may take it', line: `run ${B} --coverage ${A}` },
    { what: 'a word after a flag that may take none', line: `run --coverage worth ${A}` },
    { what: 'a file that is not there', line: `run ${A} apps/b/gone.test.ts` },
    { what: 'another root', line: `run --root elsewhere ${A}` },
    { what: 'another config', line: `run --config=other.ts ${A}` },
    { what: 'a listing', line: `list ${A}` },
    { what: 'the tests related to a file', line: `related ${A}` },
    { what: 'a watch', line: A },
  ])('$what names none, so every project is loaded: $line', ({ line }) => {
    expect(named(line)).toBeUndefined();
  });

  it('a path with a sign of a glob names none', () => {
    expect(namedFiles(['run', 'apps/[a].test.ts'], (word) => word)).toBeUndefined();
  });
});

describe('the projects of the named files', () => {
  const projects: readonly TestProjectInlineConfiguration[] = [
    { extends: true, test: { name: 'a', include: ['packages/**/*.test.ts'] } },
    { extends: true, test: { name: 'b', include: ['**/*.test.ts'], exclude: ['packages/**'] } },
  ];
  const holding = (files: readonly string[] | undefined) =>
    projectsHolding(projects, files, (own) => [...own]).map(({ test }) => [
      test?.name,
      test?.include,
    ]);
  const all = [
    ['a', ['packages/**/*.test.ts']],
    ['b', ['**/*.test.ts']],
  ];

  it('are those that hold one, each with its own files alone', () => {
    expect(holding([A])).toEqual([['a', [A]]]);
    expect(holding([A, B])).toEqual([
      ['a', [A]],
      ['b', [B]],
    ]);
  });

  it('are all of them with no file named, or with one that no project holds', () => {
    expect(holding(undefined)).toEqual(all);
    expect(holding([A, 'packages/a/a.spec.ts'])).toEqual(all);
  });
});

it('the list of unit files is read once for a run, and anew for each reload of a watch', () => {
  let asked = 0;
  const make = (): readonly string[] => {
    asked += 1;
    return [A];
  };
  const [ofRun, ofWatch] = [{}, {}];

  expect([oncePerRun(['run'], make, ofRun), oncePerRun(['run'], make, ofRun)]).toEqual([[A], [A]]);
  expect(asked).toBe(1);
  oncePerRun([], make, ofWatch);
  oncePerRun([], make, ofWatch);
  expect(asked).toBe(3);
});

// Only the repo's own config, read by node with a command line behind it, shows that the two rules are wired into it.
it(
  "this repo's config loads all ten projects for a bare run, and one for a unit file",
  { timeout: loadScaledMs(60_000) },
  async () => {
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    const config = pathToFileURL(`${root}vitest.config.ts`).href;
    // The bare run first: the list of unit files is kept for the process.
    const code = `const names = async (...words) => {
  process.argv = ['node', 'vitest', 'run', ...words];
  const { test } = (await import(${JSON.stringify(config)} + '?' + words.length)).default;
  return test.projects.map((p) => p.test.name);
};
console.log(JSON.stringify([await names(), await names('packages/pob/src/why/worth.test.ts')]));`;

    const args = ['--input-type=module', '-e', code];
    const { code: exit, out } = await runChild(process.execPath, args, root);

    expect(exit, out).toBe(0);
    // eslint-disable-next-line no-restricted-properties -- the line this test's own child printed
    const said: unknown = JSON.parse(out.trim().split('\n').at(-1) ?? '');
    expect(said).toEqual([
      [
        'overlay-vue',
        'overlay-vue-unit',
        'hub-vue',
        'hub-vue-unit',
        'own-legs',
        'native-tests',
        'pob-e2e',
        'browser-ext',
        'browser-ext-e2e',
        'browser-ext-dom',
      ],
      ['overlay-vue-unit'],
    ]);
  },
);

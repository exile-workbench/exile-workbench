// @layer module. The bench contract scan (S9 R39, AC59): nothing the gate runs names the durability program, and its pre-registration is fixed with an empty results section.
// eslint-disable-next-line no-restricted-imports -- S9 R39: the scan reads every test file, script and package manifest on disk
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const PROGRAM = 'put-durable-full';
const SELF = 'bench-scan.test.ts';
const SKIPPED_DIRS = ['node_modules', 'dist', 'target', 'coverage'] as const;
const PREREG = 'packages/store/bench/put-durable-full.prereg.md';
const SECTIONS = ['Setup', 'Arms', 'Metric', 'Rule'] as const;

const ManifestSchema = z.looseObject({
  scripts: z.record(z.string(), z.string()).exactOptional(),
});

type Mention = { readonly file: string; readonly line: number };

const walk = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const skipped = entry.name.startsWith('.') || SKIPPED_DIRS.some((n) => n === entry.name);
      return skipped ? [] : walk(path);
    }
    return entry.isFile() ? [path] : [];
  });

/** Every line of `text` naming the program, as `file:line`. */
const mentions = (file: string, text: string): readonly Mention[] =>
  text.split('\n').flatMap((line, i) => (line.includes(PROGRAM) ? [{ file, line: i + 1 }] : []));

const testFiles = (): readonly string[] =>
  ['apps', 'packages', 'scripts']
    .flatMap((top) => walk(join(ROOT, top)))
    .filter((path) => path.endsWith('.test.ts') && basename(path) !== SELF);

const scriptFiles = (): readonly string[] =>
  walk(join(ROOT, 'scripts')).filter((path) => basename(path) !== SELF);

const manifests = (): readonly string[] => [
  join(ROOT, 'package.json'),
  ...['apps', 'packages'].flatMap((top) =>
    readdirSync(join(ROOT, top), { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() && readdirSync(join(ROOT, top, entry.name)).includes('package.json'),
      )
      .map((entry) => join(ROOT, top, entry.name, 'package.json')),
  ),
];

const manifestScripts = (path: string): string => {
  const parsed = parseJson(readFileSync(path, 'utf8'), ManifestSchema, path);
  if (!parsed.ok) {
    throw new Error(`bench scan: ${path} does not parse`);
  }
  return Object.entries(parsed.value.scripts ?? {})
    .map(([name, command]) => `${name}: ${command}`)
    .join('\n');
};

const fileMentions = (files: readonly string[], read: (path: string) => string): string[] =>
  files.flatMap((path) =>
    mentions(relative(ROOT, path), read(path)).map((m) => `${m.file}:${String(m.line)}`),
  );

/** The body of `## <name>` up to the next `## ` heading, null when the heading is absent. */
const section = (text: string, name: string): string | null => {
  const lines = text.split('\n');
  const start = lines.indexOf(`## ${name}`);
  if (start === -1) {
    return null;
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
};

describe('bench scan', () => {
  it('no test file, gate script or package script imports or starts bench/put-durable-full.ts, and the pre-registration holds the setup, arms, metric and rule sections with an empty results section', () => {
    const tests = testFiles();
    const found = [
      ...fileMentions(tests, (path) => readFileSync(path, 'utf8')),
      ...fileMentions(scriptFiles(), (path) => readFileSync(path, 'utf8')),
      ...fileMentions(manifests(), manifestScripts),
    ];
    const prereg = readFileSync(join(ROOT, PREREG), 'utf8');

    expect(tests.length).toBeGreaterThan(100);
    expect(found).toEqual([]);
    for (const name of SECTIONS) {
      expect(section(prereg, name), name).toMatch(/\S/u);
    }
    expect(section(prereg, 'Rule')).toContain('`S5:328`');
    expect(section(prereg, 'Rule')).toContain('`S2:102`');
    expect(section(prereg, 'Results')).toBe('');
  });

  it('the matcher names a planted mention by file and line', () => {
    expect(mentions('a.test.ts', `x\nimport '../bench/${PROGRAM}.ts';`)).toEqual([
      { file: 'a.test.ts', line: 2 },
    ]);
  });
});

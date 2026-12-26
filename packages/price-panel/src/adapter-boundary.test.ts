// @layer module. S21 R2, R3, AC2: the package holds no game and reaches into no app, vendor tree or EE2 alias; the PoE2
// adapter parses no answer and imports no view file; every name the EE2 patches import from `@ew/poe2-panel` is still
// exported there. Tests are left out: the package's own tests use a requestOf fake.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const PKG = import.meta.dirname;
const ROOT = join(PKG, '..', '..', '..');
const PANEL = join(ROOT, 'apps', 'overlay', 'src', 'poe2-panel');
const PATCHES = join(ROOT, 'patches', 'ee2');

type Source = { readonly path: string; readonly text: string };
type PatchImport = { readonly spec: string; readonly name: string };

const IMPORT = /(?:\bfrom\s+|\bimport\s+|\bimport\()['"]([^'"]+)['"]/gu;
const GAME = /['"]poe[12]['"]/gu;
const ANSWER_WORK = ['PriceAnswerSchema', 'parseJson'] as const;
const PATCH_IMPORT = /\bimport\s+(?:type\s+)?(\{[^}]*\}|\w+)\s+from\s+"(@ew\/poe2-panel[^"]*)"/gu;
const EXPORT_DECL = /\bexport\s+(?:const|let|function|type|interface|class)\s+(\w+)/gu;
const EXPORT_LIST = /\bexport\s+(?:type\s+)?\{([^}]*)\}/gu;

/** A folder's non-test .ts and .vue files, by `<prefix>/<path relative to it>`. */
const sourcesOf = (dir: string, prefix: string): Source[] =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((name) => name.replaceAll('\\', '/'))
    .filter((name) => /\.(?:ts|vue)$/u.test(name) && !/\.(?:test|testkit)\.ts$/u.test(name))
    .map((name) => ({ path: `${prefix}/${name}`, text: readFileSync(join(dir, name), 'utf8') }));

const importsOf = (text: string): string[] =>
  [...text.matchAll(IMPORT)].map(([, spec = '']) => spec);

/** R2: every game literal and every import from apps/, vendor/ or @ew/ in a package file. */
const packageFindings = (sources: readonly Source[]): string[] =>
  sources.flatMap(({ path, text }) => [
    ...[...text.matchAll(GAME)].map(([match]) => `${path}: the game literal ${match}`),
    ...importsOf(text)
      .filter((spec) => /(?:^|\/)(?:apps|vendor)\//u.test(spec) || spec.startsWith('@ew/'))
      .map((spec) => `${path}: imports ${spec}`),
  ]);

/** R3: every answer parser and every view file an adapter file reaches for. */
const adapterFindings = (sources: readonly Source[]): string[] =>
  sources.flatMap(({ path, text }) => [
    ...ANSWER_WORK.filter((name) => new RegExp(`\\b${name}\\b`, 'u').test(text)).map(
      (name) => `${path}: uses ${name}`,
    ),
    ...importsOf(text)
      .filter((spec) => /(?:^|\/)view\//u.test(spec))
      .map((spec) => `${path}: imports ${spec}`),
  ]);

/** The names of one import clause: `{ a, type B, c as d }` gives a, B, c; a default import gives `default`. */
const namesOf = (clause: string): string[] =>
  clause.startsWith('{')
    ? clause
        .slice(1, -1)
        .split(',')
        .map((part) =>
          part
            .trim()
            .replace(/\s+/gu, ' ')
            .replace(/^type /u, ''),
        )
        .map((part) => part.split(' as ')[0] ?? '')
        .filter((name) => name !== '')
    : ['default'];

/** Every `@ew/poe2-panel` import a patch's resulting text carries (its added and context lines). */
const patchImports = (patch: string): PatchImport[] => {
  const text = patch
    .split(/\r?\n/u)
    .filter((line) => line.startsWith('+') || line.startsWith(' '))
    .map((line) => line.slice(1))
    .join('\n');
  return [...text.matchAll(PATCH_IMPORT)].flatMap(([, clause = '', spec = '']) =>
    namesOf(clause).map((name) => ({ spec, name })),
  );
};

/** The names a module's text exports, `export { default as X }` naming X. */
const exportedNames = (text: string): ReadonlySet<string> =>
  new Set([
    ...[...text.matchAll(EXPORT_DECL)].map(([, name = '']) => name),
    ...[...text.matchAll(EXPORT_LIST)].flatMap(([, list = '']) =>
      list
        .split(',')
        .map((part) =>
          part
            .trim()
            .replace(/\s+/gu, ' ')
            .replace(/^type /u, ''),
        )
        .map((part) => part.split(' as ').at(-1) ?? '')
        .filter((name) => name !== ''),
    ),
  ]);

/** The file an `@ew/poe2-panel` path names, relative to panel/: the bare alias is its index. */
const fileOf = (spec: string): string => {
  const rest = spec.slice('@ew/poe2-panel'.length).replace(/^\//u, '');
  if (rest === '') {
    return 'index.ts';
  }
  return /\.(?:ts|vue)$/u.test(rest) ? rest : `${rest}.ts`;
};

/** Every patch import whose name the module no longer exports; `read` answers a panel file's text or null. */
const missingExports = (
  imports: readonly PatchImport[],
  read: (file: string) => string | null,
): string[] =>
  imports.flatMap(({ spec, name }) => {
    const file = fileOf(spec);
    const text = read(file);
    if (text === null) {
      return [`${spec}: no file panel/${file}`];
    }
    const found = file.endsWith('.vue') ? name === 'default' : exportedNames(text).has(name);
    return found ? [] : [`${spec}: ${name} is not exported`];
  });

const readPanel = (file: string): string | null => {
  const sources = sourcesOf(PANEL, 'panel');
  return sources.find((s) => s.path === `panel/${file}`)?.text ?? null;
};

describe('adapter boundary', () => {
  it("no game literal or apps, vendor or @ew import in the package's non-test files (its tests use a requestOf fake), no answer parsing or view import in the adapter, every name the EE2 patches import still exported, and each planted case named", () => {
    const pkg = sourcesOf(PKG, 'pkg');
    const panel = sourcesOf(PANEL, 'panel');
    expect(pkg.map((s) => s.path)).toEqual(
      expect.arrayContaining(['pkg/adapter.ts', 'pkg/price-door.ts', 'pkg/PriceBlock.vue']),
    );
    expect(panel.map((s) => s.path)).toEqual(
      expect.arrayContaining(['panel/poe2-adapter.ts', 'panel/EwPricePanel.vue']),
    );
    expect(packageFindings(pkg)).toEqual([]);
    expect(adapterFindings(panel)).toEqual([]);

    const imports = readdirSync(PATCHES)
      .filter((name) => name.endsWith('.patch'))
      .flatMap((name) => patchImports(readFileSync(join(PATCHES, name), 'utf8')));
    // R3's names, each read from the patches themselves.
    expect(imports.map((i) => `${i.spec} ${i.name}`)).toEqual(
      expect.arrayContaining([
        '@ew/poe2-panel PricePanel',
        '@ew/poe2-panel/quick/quick-config setPanelHost',
        '@ew/poe2-panel/quick/QuickPriceWidget.vue default',
        '@ew/poe2-panel/bank-limits useBankLimits',
        '@ew/poe2-panel/trade-data-retry loadTradeDataWithRetry',
        '@ew/poe2-panel/english-only normalizeLanguage',
      ]),
    );
    expect(missingExports(imports, readPanel)).toEqual([]);

    expect(packageFindings([{ path: 'pkg/a.ts', text: "const game = 'poe2';" }])).toEqual([
      "pkg/a.ts: the game literal 'poe2'",
    ]);
    expect(
      packageFindings([
        { path: 'pkg/b.ts', text: "import { x } from '../../../apps/overlay/src/main/mount.ts';" },
        { path: 'pkg/c.ts', text: "import { y } from '@ew/poe2-panel/bank-limits';" },
      ]),
    ).toEqual([
      'pkg/b.ts: imports ../../../apps/overlay/src/main/mount.ts',
      'pkg/c.ts: imports @ew/poe2-panel/bank-limits',
    ]);
    expect(
      adapterFindings([
        { path: 'panel/d.ts', text: "import { parseJson } from '@exile-workbench/contracts';" },
        {
          path: 'panel/e.ts',
          text: "import { chipsOf } from '../../price-panel/src/view/chips.ts';",
        },
      ]),
    ).toEqual([
      'panel/d.ts: uses parseJson',
      'panel/e.ts: imports ../../price-panel/src/view/chips.ts',
    ]);
    expect(
      missingExports([{ spec: '@ew/poe2-panel/bank-limits', name: 'gone' }], readPanel),
    ).toEqual(['@ew/poe2-panel/bank-limits: gone is not exported']);
  });
});

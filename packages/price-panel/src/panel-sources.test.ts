// @layer module. S21 R32, R34, AC26 (S20 AC10's scan, moved with the sheet): the package and the PoE2 adapter carry no
// <style> block, import from the kit only its recipes and theme, and hold no colour literal, no class of the banned
// families, no middle dot and no text arrow. Tests are left out: this file plants every case it names.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const PKG = import.meta.dirname;
const PANEL = join(PKG, '..', '..', '..', 'apps', 'overlay', 'src', 'poe2-panel');
const KIT = '@exile-workbench/ui';

type Source = { readonly path: string; readonly text: string };

const IMPORT = /(?:\bfrom\s+|\bimport\s+|@import\s+|\bimport\()['"]([^'"]+)['"]/gu;
const HEX = /(?<![\w&])#[0-9a-f]{3,8}\b/giu;
const COLOUR_FN = /\b(?:rgba?|hsla?|oklch)\(/giu;
const FAMILY = /\b[a-z]+(?:-[a-z]+)*-(?:pink|purple|violet|fuchsia|rose|indigo)(?:-\d{2,3})?\b/gu;
// R34: no middle dot and no arrow character in a drawn text; the trees hold none anywhere, so the whole text is read.
const MIDDLE_DOT = /·/gu;
const ARROW = /[←-⇿]/gu;

const kitAllowed = (spec: string): boolean =>
  spec === `${KIT}/recipes` || spec === `${KIT}/theme.css`;

/** The rule an import breaks, or null. */
const importRule = (spec: string): string | null => {
  if (spec === 'reka-ui' || spec.startsWith('reka-ui/')) {
    return 'imports reka-ui';
  }
  if (spec.includes('lucide')) {
    return 'imports lucide';
  }
  if (!spec.startsWith(KIT) || kitAllowed(spec)) {
    return null;
  }
  return spec.endsWith('.vue')
    ? 'imports a kit .vue file'
    : `imports ${spec}, not recipes or theme.css`;
};

/** Every rule a source breaks, as `<path>: <rule>`. */
const violations = (sources: readonly Source[]): string[] =>
  sources.flatMap(({ path, text }) => [
    // An SFC block opens a line: a comment naming the tag is no block.
    ...(path.endsWith('.vue') && /^<style\b/mu.test(text) ? [`${path}: a <style> block`] : []),
    ...[...text.matchAll(IMPORT)].flatMap(([, spec = '']) => {
      const rule = importRule(spec);
      return rule === null ? [] : [`${path}: ${rule}`];
    }),
    ...[...text.matchAll(HEX), ...text.matchAll(COLOUR_FN)].map(
      ([match]) => `${path}: the colour literal ${match}`,
    ),
    ...[...text.matchAll(FAMILY)].map(([match]) => `${path}: the class ${match}`),
    ...[...text.matchAll(MIDDLE_DOT)].map(([match]) => `${path}: the middle dot ${match}`),
    ...[...text.matchAll(ARROW)].map(([match]) => `${path}: the text arrow ${match}`),
  ]);

/** A folder's non-test .vue, .ts and .css files as text, by `<prefix>/<path relative to it>`. */
const sourcesOf = (dir: string, prefix: string): Source[] =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((name) => name.replaceAll('\\', '/'))
    .filter((name) => /\.(?:vue|ts|css)$/u.test(name) && !name.endsWith('.test.ts'))
    .map((name) => ({ path: `${prefix}/${name}`, text: readFileSync(join(dir, name), 'utf8') }));

describe('panel sources', () => {
  it('no style block, colour literal, banned colour family, middle dot or text arrow in the package and the adapter, kit imports recipes or theme.css only, and each planted case named', () => {
    const sources = [...sourcesOf(PKG, 'pkg'), ...sourcesOf(PANEL, 'panel')];
    expect(sources.map((s) => s.path)).toEqual(
      expect.arrayContaining([
        'pkg/PriceBlock.vue',
        'pkg/panel.css',
        'pkg/view/chips.ts',
        'panel/EwPricePanel.vue',
        'panel/quick/QuickPriceWidget.vue',
      ]),
    );
    expect(sources.filter((s) => s.path.endsWith('.test.ts'))).toEqual([]);
    // Every source is read as text, panel.css included (an empty text would pass every rule).
    expect(sources.filter((s) => s.text.trim() === '').map((s) => s.path)).toEqual([]);
    expect(violations(sources)).toEqual([]);

    const planted: readonly (readonly [Source, string])[] = [
      [
        { path: 'A.vue', text: '<template><i /></template>\n<style scoped>.a {}</style>' },
        'A.vue: a <style> block',
      ],
      [{ path: 'b.ts', text: "import { Primitive } from 'reka-ui';" }, 'b.ts: imports reka-ui'],
      [{ path: 'c.ts', text: "import { X } from 'lucide-vue-next';" }, 'c.ts: imports lucide'],
      [
        {
          path: 'D.vue',
          text: `<script setup>import Badge from '${KIT}/src/badge/Badge.vue';</script>`,
        },
        'D.vue: imports a kit .vue file',
      ],
      [
        { path: 'e.ts', text: `import { x } from '${KIT}/src/lib/cn.ts';` },
        `e.ts: imports ${KIT}/src/lib/cn.ts, not recipes or theme.css`,
      ],
      [{ path: 'f.css', text: '.a { color: #1f2937; }' }, 'f.css: the colour literal #1f2937'],
      [
        { path: 'g.css', text: '.a { color: oklch(0.5 0.1 200); }' },
        'g.css: the colour literal oklch(',
      ],
      [
        { path: 'H.vue', text: '<div class="bg-violet-500 p-2" />' },
        'H.vue: the class bg-violet-500',
      ],
      [{ path: 'I.vue', text: '<div class="text-pink" />' }, 'I.vue: the class text-pink'],
      [
        { path: 'J.vue', text: '<span>{{ asks }} · {{ outliers }}</span>' },
        'J.vue: the middle dot ·',
      ],
      [{ path: 'k.ts', text: 'const line = `search → drop`;' }, 'k.ts: the text arrow →'],
    ];
    for (const [source, named] of planted) {
      expect(violations([source])).toEqual([named]);
    }
    // The allowed kit imports, a Vue slot shorthand and main's IPC event names (`->`, no arrow character) pass.
    expect(
      violations([
        {
          path: 'ok.ts',
          text: `import { cn } from '${KIT}/recipes';\n@import '${KIT}/theme.css';\nconst e = 'CLIENT->MAIN::user-action';`,
        },
        { path: 'Ok.vue', text: '<template #default><b /></template>' },
      ]),
    ).toEqual([]);
  });
});

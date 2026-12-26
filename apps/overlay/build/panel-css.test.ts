// @layer module. S20 R1, R3, R5, R6, AC2-AC4: the panel sheet compiles by Tailwind 4 into one @scope (.ew-ui) block,
// a broken input answers ok false naming panel.css, and the ?raw plugin hands Vite the compiled text.
import { join } from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { compilePanelCss, panelCssPlugin } from './panel-css.mjs';

const FIXTURES = join(import.meta.dirname, 'fixtures', 'panel-css');
const glob = (path: string): string => path.replaceAll('\\', '/');
const SCANNED = [glob(join(FIXTURES, 'scanned', '**', '*.html'))] as const;
// S21 R32: the sheet moved to the price panel package.
const PANEL_CSS = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'packages',
  'price-panel',
  'src',
  'panel.css',
);

const ok = async (input: string, sources: readonly string[]): Promise<string> => {
  const out = await compilePanelCss({ input, sources });
  if (!out.ok) {
    throw new Error(out.error);
  }
  return out.css;
};

describe('compilePanelCss', () => {
  it("the fixture compiles to one @scope (.ew-ui) block with no @layer, @tailwind, @apply, @import or preflight, theme properties on :scope, @property and @keyframes outside, the fixture vue's utility present and an unscanned file's utility absent", async () => {
    const css = await ok(join(FIXTURES, 'input.css'), SCANNED);
    expect(css).not.toMatch(/@(layer|tailwind|apply|import)\b/u);

    const root = postcss.parse(css);
    const top = root.nodes.filter((n) => n.type !== 'comment');
    const scopes = top.filter(
      (n): n is postcss.AtRule => n.type === 'atrule' && n.name === 'scope',
    );
    expect(scopes).toHaveLength(1);
    const scope = scopes[0];
    expect(scope?.params).toBe('(.ew-ui)');
    // Outside the scope only @property and @keyframes.
    const outside = top.filter((n) => !(n.type === 'atrule' && n.name === 'scope'));
    expect(outside.length).toBeGreaterThan(0);
    for (const node of outside) {
      expect(node.type === 'atrule' ? node.name : node.type).toMatch(/^(property|keyframes)$/u);
    }
    expect(outside.some((n) => n.type === 'atrule' && n.name === 'property')).toBe(true);
    expect(outside.some((n) => n.type === 'atrule' && n.name === 'keyframes')).toBe(true);

    const selectors: string[] = [];
    let keyframesInside = 0;
    scope?.walk((node) => {
      if (node.type === 'rule') {
        selectors.push(...node.selectors);
      }
      if (node.type === 'atrule' && (node.name === 'keyframes' || node.name === 'property')) {
        keyframesInside += 1;
      }
    });
    expect(keyframesInside).toBe(0);
    // No preflight: no rule on every element, html, body or a bare element.
    expect(selectors.filter((s) => /^(\*|html|body|::|button|input)/u.test(s.trim()))).toEqual([]);
    expect(selectors).not.toContain(':root');
    expect(selectors).not.toContain(':host');
    // The theme's custom properties (the kit's :root and Tailwind's) sit on :scope.
    const themeRules: postcss.Rule[] = [];
    scope?.walkRules((rule) => {
      if (rule.selector === ':scope') {
        themeRules.push(rule);
      }
    });
    const declared = themeRules.flatMap((r) =>
      r.nodes.flatMap((d) => (d.type === 'decl' ? [d.prop] : [])),
    );
    expect(declared).toContain('--w-panel');
    expect(declared).toContain('--text-4xl');

    expect(selectors).toContain('.text-4xl');
    expect(selectors).toContain('.bg-ew-panel');
    expect(selectors).not.toContain('.tracking-widest');
  });

  it('an unknown @apply, an empty input and a planted leftover @layer answer ok false naming panel.css, and the real panel.css answers ok true', async () => {
    const apply = await compilePanelCss({ input: join(FIXTURES, 'bad-apply.css'), sources: [] });
    expect(apply.ok).toBe(false);
    expect(apply.ok ? '' : apply.error).toMatch(/^panel\.css: /u);

    const empty = await compilePanelCss({ input: join(FIXTURES, 'empty.css'), sources: [] });
    expect(empty.ok).toBe(false);
    expect(empty.ok ? '' : empty.error).toMatch(/^panel\.css: .*empty/u);

    const layered = await compilePanelCss({
      input: join(FIXTURES, 'input.css'),
      sources: SCANNED,
      post: (css) => `@layer utilities { .x { color: red; } }\n${css}`,
    });
    expect(layered.ok).toBe(false);
    expect(layered.ok ? '' : layered.error).toMatch(/^panel\.css: .*@layer/u);

    const real = await compilePanelCss({ input: PANEL_CSS, sources: [] });
    expect(real.ok ? 'ok' : real.error).toBe('ok');
  });
});

describe('panelCssPlugin', () => {
  it('loads only the package panel.css?raw as export default of the JSON string, null for panel.css, panel.css?inline and any other id, enforce pre', () => {
    const css = '@scope (.ew-ui) { .a { color: "x"; } }';
    const plugin = panelCssPlugin(css);
    expect(plugin.name).toBe('ew-panel-css');
    expect(plugin.enforce).toBe('pre');
    const at = 'C:\\repo\\packages\\price-panel\\src\\panel.css';
    expect(plugin.load(`${at}?raw`)).toBe(`export default ${JSON.stringify(css)};`);
    expect(plugin.load(`${glob(at)}?raw`)).toBe(`export default ${JSON.stringify(css)};`);
    expect(plugin.load(at)).toBeNull();
    expect(plugin.load(`${at}?inline`)).toBeNull();
    expect(plugin.load('C:/repo/apps/overlay/src/other/panel.css?raw')).toBeNull();
    expect(plugin.load('C:/repo/packages/price-panel/src/PriceBlock.vue')).toBeNull();
  });
});

describe('compilePanelCss package sheet', () => {
  it('the package panel.css compiles to one @scope (.ew-ui) block with a PriceBlock-only utility, and the plugin loads the package panel.css?raw and answers null for the old poe2-panel path', async () => {
    const css = await ok(PANEL_CSS, []);
    const root = postcss.parse(css);
    const scopes = root.nodes.filter(
      (n): n is postcss.AtRule => n.type === 'atrule' && n.name === 'scope',
    );
    expect(scopes.map((s) => s.params)).toEqual(['(.ew-ui)']);
    const selectors: string[] = [];
    scopes[0]?.walkRules((rule) => {
      selectors.push(...rule.selectors);
    });
    // gap-x-3 spaces the market strip: PriceBlock.vue is its only user, so the package's own @source reached it.
    expect(selectors).toContain('.gap-x-3');

    const plugin = panelCssPlugin(css);
    expect(plugin.load('C:/repo/packages/price-panel/src/panel.css?raw')).toBe(
      `export default ${JSON.stringify(css)};`,
    );
    expect(plugin.load('C:/repo/apps/overlay/src/poe2-panel/panel.css?raw')).toBeNull();
  });
});

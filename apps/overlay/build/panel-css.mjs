// The panel's sheet (S20 R1, R3, R5, R6): Tailwind 4 compiles panel.css, a post-step puts every style rule inside one
// @scope (.ew-ui) block so nothing reaches EE2's Tailwind 3 page, and a Vite plugin hands the text to `panel.css?raw`.
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';

const LEFTOVER = /@(layer|tailwind|apply|import)\b/u;

/** Tailwind 4's theme selectors, rewritten onto the scope root. @param {string} selector */
const toScope = (selector) =>
  selector.trim() === ':root' || selector.trim() === ':host' ? ':scope' : selector;

/**
 * Unlayered and scoped: `@layer` wrappers are opened, the `properties` fallback layer is dropped (Electron's Chromium
 * registers @property), `@property` and `@keyframes` stay global (neither may nest in @scope), the rest moves inside.
 * @param {import('postcss').Root} root
 */
const scopeSheet = (root) => {
  const scope = postcss.atRule({ name: 'scope', params: '(.ew-ui)' });
  /** @type {import('postcss').ChildNode[]} */
  const global = [];
  /** @param {import('postcss').Container} container */
  const visit = (container) => {
    for (const node of [...(container.nodes ?? [])]) {
      if (node.type === 'comment') {
        continue;
      }
      if (node.type === 'atrule' && node.name === 'layer') {
        if (node.params.trim() !== 'properties' && node.nodes !== undefined) {
          visit(node);
        }
        continue;
      }
      if (node.type === 'atrule' && (node.name === 'property' || node.name === 'keyframes')) {
        global.push(node.remove());
        continue;
      }
      if (node.type === 'rule') {
        node.selectors = [...new Set(node.selectors.map(toScope))];
      }
      scope.append(node.remove());
    }
  };
  visit(root);
  return postcss.root({ nodes: [...global, scope] }).toString();
};

/**
 * @param {{ readonly input: string, readonly sources: readonly string[], readonly post?: (css: string) => string }} args
 *   `input` the entry sheet's path, `sources` absolute globs Tailwind scans beside the sheet's own @source lines,
 *   `post` a test's step after the scope transform.
 * @returns {Promise<{ ok: true, css: string } | { ok: false, error: string }>}
 */
export const compilePanelCss = async ({ input, sources, post }) => {
  let css;
  try {
    const text = readFileSync(input, 'utf8');
    const extra = sources.map((source) => `@source ${JSON.stringify(source)};`).join('\n');
    const result = await postcss([tailwind({ base: dirname(input), optimize: false })]).process(
      `${text}\n${extra}\n`,
      { from: input },
    );
    css = scopeSheet(result.root);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error));
  }
  const out = post === undefined ? css : post(css);
  let declarations = 0;
  postcss.parse(out).walkDecls(() => {
    declarations += 1;
  });
  if (declarations === 0) {
    return refuse('the compiled sheet is empty');
  }
  const leftover = LEFTOVER.exec(out);
  if (leftover !== null) {
    return refuse(`the compiled sheet still holds ${leftover[0]}`);
  }
  return { ok: true, css: out };
};

/** The Result refusal every failure answers. @param {string} why @returns {{ ok: false, error: string }} */
function refuse(why) {
  return { ok: false, error: `panel.css: ${why}` };
}

/** @typedef {{ readonly name: string, readonly enforce: 'pre', readonly load: (id: string) => string | null }} PanelCssPlugin */

// S21 R32: the sheet lives in the price panel package; the old poe2-panel path answers null.
const RAW_ID = /\/packages\/price-panel\/src\/panel\.css\?raw$/u;

/**
 * The compiled sheet as the module `panel.css?raw`, before Vite's own raw loader reads the source text.
 * @param {string} css
 * @returns {PanelCssPlugin}
 */
export const panelCssPlugin = (css) => ({
  name: 'ew-panel-css',
  enforce: 'pre',
  load: (id) =>
    RAW_ID.test(id.replaceAll('\\', '/')) ? `export default ${JSON.stringify(css)};` : null,
});

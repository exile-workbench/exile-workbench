// The bundle steps' file helpers (S6 R14, S23 R5), one home for the EE2 and APT steps: posix, writeAtomic, readKey, CORE_BUILD, asciiText.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, sep } from 'node:path';
import type { BuildOptions } from 'esbuild';

/** A path in the forward-slash form esbuild's stdin imports read on every OS. */
export const posix = (path: string): string => path.split(sep).join('/');

/** Writes beside the target and renames, so a parallel reader sees the old or the new file, never half. */
export const writeAtomic = (path: string, data: string | Uint8Array): void => {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
};

/** A bundle's stored key, null when none is written. */
export const readKey = (path: string): string | null =>
  existsSync(path) ? readFileSync(path, 'utf8').trim() : null;

/**
 * How esbuild makes a core, EE2's and APT's alike. Vue is the one file of its runtime in production mode: Node's own entry
 * is CommonJS and brings the template compiler with Babel's parser, 1.9 MB of source a core that renders nothing holds for as
 * long as the daemon runs. The `import.meta.env` members stand for the inject file's `ee2Env` (R14).
 */
export const CORE_BUILD: Readonly<BuildOptions> & { readonly write: false } = {
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
  logLevel: 'error',
  // The UI the widget registry imports: nothing on the parse and preset path renders one.
  loader: { '.vue': 'empty', '.css': 'empty', '.png': 'empty', '.svg': 'empty' },
  alias: { vue: 'vue/dist/vue.runtime.esm-browser.prod.js' },
  define: {
    'import.meta.env.BASE_URL': 'ee2Env.baseUrl',
    'import.meta.env.DEV': 'false',
    'import.meta.env.PROD': 'true',
    'import.meta.env.MODE': '"production"',
  },
} as const;

const NOT_ASCII = /[^\0-\x7F]/g;
const RAW = '.raw`';

/**
 * A JavaScript or JSON text with every character past ASCII as its `\uXXXX`: a decoded file is held at one byte a character
 * only while all of it is ASCII, and a single other one doubles the memory of the whole text for the life of the process. An
 * escape means the same in a string, a template and a regular expression, not after a lone backslash nor in a raw template.
 * The first is refused, the second where it is written `.raw` with its backtick and holds no other template before the character.
 */
// yagni: a raw template under another name, or one with a template inside it, is changed unseen. A parser's walk over the
// tagged templates finds them, once a bundle holds one past ASCII.
export const asciiText = (text: string, name: string): string => {
  const raws = text.split(RAW).slice(1);
  if (raws.some((rest) => rest.slice(0, rest.indexOf('`')).search(NOT_ASCII) !== -1)) {
    throw new Error(`${name}: a raw template holds a character that is not ASCII`);
  }
  return text.replace(NOT_ASCII, (char, at: number) => {
    let slashes = 0;
    while (text[at - slashes - 1] === '\\') {
      slashes += 1;
    }
    if (slashes % 2 === 1) {
      throw new Error(`${name}: a backslash stands before a character that is not ASCII`);
    }
    return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
  });
};

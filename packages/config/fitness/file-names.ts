// TS-SHAPE-12: every file and folder name under apps/ and packages/ is kebab-case (`.vue` components PascalCase), walked from disk.
// eslint-disable-next-line no-restricted-imports -- the file names on disk, and the sources the fitness scans read, are the subject of these checks
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)*$/u;
const PASCAL_VUE = /^[A-Z][A-Za-z0-9]*\.vue$/u;
// Generated or third-party names the rule does not own: dependencies, build output, generated/ (gitignored build output, e.g. the EE2 core data), recorded fixtures, schema snapshots named after their zod type, READMEs, the overlay's VENDOR.md (S6 R1), WXT's gitignored build output and generated types (.output, .wxt; S32 R5).
const SKIPPED = [
  'node_modules',
  'dist',
  'generated',
  'fixtures',
  'snapshots',
  '.output',
  '.wxt',
] as const;

// A planted fixture is stored as `<name>.ts.txt` or `<name>.vue.txt` so no linter reads it as code: the rule judges the name under it.
const allowed = (raw: string): boolean => {
  const name = raw.replace(/\.(?<code>ts|vue)\.txt$/u, '.$<code>');
  if (name.endsWith('.vue')) {
    return PASCAL_VUE.test(name);
  }
  return name.startsWith('.') || name === 'README.md' || name === 'VENDOR.md' || KEBAB.test(name);
};

const walk = (root: string, dir: string): readonly string[] =>
  readdirSync(join(root, dir), { withFileTypes: true })
    .filter((entry) => !SKIPPED.some((skipped) => skipped === entry.name))
    .flatMap((entry) => {
      const path = `${dir}/${entry.name}`;
      return [path, ...(entry.isDirectory() ? walk(root, path) : [])];
    });

/** Every path under `<root>/apps` and `<root>/packages` whose own name breaks the rule. */
export const badNames = (root: string): readonly string[] =>
  ['apps', 'packages']
    .filter((dir) => existsSync(join(root, dir)))
    .flatMap((dir) => walk(root, dir))
    .filter((path) => !allowed(path.slice(path.lastIndexOf('/') + 1)));

/** S35 R11 (AC11): every `.ts` source under `<root>/apps` and `<root>/packages` with its text, walked as `badNames` walks. */
export const sourcesUnder = (
  root: string,
): readonly { readonly path: string; readonly text: string }[] =>
  ['apps', 'packages']
    .filter((dir) => existsSync(join(root, dir)))
    .flatMap((dir) => walk(root, dir))
    .filter((path) => path.endsWith('.ts'))
    .map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }));

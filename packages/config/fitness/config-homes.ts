// TS-TOOL-4, its ESLint and Prettier halves: the repo's one ESLint config is the root eslint.config.js, its one Prettier config
// is packages/config/prettier.json (named by the root package.json), and that file sets no option Prettier does not know.
// The checks take paths and texts, so a planted case needs no live config file on disk (ESLint and Prettier would load one).
import { join } from 'node:path';
import { getSupportInfo } from 'prettier';
import ts from 'typescript';
import { NOT_OURS, walk } from './local-modules.ts';

const ESLINT_HOME = 'eslint.config.js';
export const PRETTIER_HOME = 'packages/config/prettier.json';
const PRETTIER_NAME = '@exile-workbench/config/prettier';

// Beyond NOT_OURS: generated output (gitignored, as file-names.ts skips it; APT's tree carries its own eslint.config.mjs)
// and planted fixture trees (their configs are the planted subject of other checks).
const SKIPPED = [...NOT_OURS, 'generated', 'fixtures'] as const;

const ESLINT_FILES = [
  /^eslint\.config\.[cm]?[jt]s$/u,
  /^\.eslintrc(?:\.(?:c?js|ya?ml|json))?$/u,
] as const;
const PRETTIER_FILES = [
  /^\.prettierrc$/u,
  /^\.prettierrc\.(?:json5?|ya?ml|toml|[cm]?[jt]s)$/u,
  /^prettier\.config\.[cm]?[jt]s$/u,
] as const;
// Keys a Prettier config may hold besides options (prettier.io/docs/configuration).
const CONFIG_KEYS = ['$schema', 'overrides'] as const;

const isEslintFile = (name: string): boolean => ESLINT_FILES.some((re) => re.test(name));
const isPrettierFile = (name: string): boolean => PRETTIER_FILES.some((re) => re.test(name));

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** A JSON text's top-level object (read as TypeScript reads a config file), undefined for a parse error or a non-object. */
const parseObject = (text: string): Readonly<Record<string, unknown>> | undefined => {
  const read = ts.parseConfigFileTextToJson('config.json', text);
  const parsed: unknown = read.config;
  return read.error === undefined && typeof parsed === 'object' && parsed !== null
    ? Object.fromEntries(Object.entries(parsed))
    : undefined;
};

const unreadable = (path: string): string =>
  `TS-TOOL-4: ${path} does not parse as a JSON object, so its config keys cannot be checked. Fix: correct the JSON`;

/** The ESLint and Prettier config files and every package.json under `root`, as repo-relative paths. */
export const configFiles = (root: string): readonly string[] =>
  walk(root, '', (_path, name) => SKIPPED.some((skipped) => skipped === name)).filter((path) => {
    const name = baseName(path);
    return name === 'package.json' || isEslintFile(name) || isPrettierFile(name);
  });

const packageViolations = (path: string, text: string): readonly string[] => {
  const json = parseObject(text);
  if (json === undefined) {
    return [unreadable(path)];
  }
  const prettier = json['prettier'];
  const named = typeof prettier === 'string' ? prettier : JSON.stringify(prettier ?? 'none');
  return [
    ...('eslintConfig' in json
      ? [`TS-TOOL-4: ${path} holds an eslintConfig. Fix: move the rules into ${ESLINT_HOME}`]
      : []),
    ...(path === 'package.json' && prettier !== PRETTIER_NAME
      ? [
          `TS-TOOL-4: package.json names Prettier config ${named}. Fix: set "prettier": "${PRETTIER_NAME}"`,
        ]
      : []),
    ...(path !== 'package.json' && prettier !== undefined
      ? [`TS-TOOL-4: ${path} holds a prettier config. Fix: delete it, ${PRETTIER_HOME} is the one`]
      : []),
  ];
};

/**
 * TS-TOOL-4: every ESLint or Prettier config among `paths` outside its one home, and each package.json that holds or
 * misnames one; `read` answers a package.json's text.
 */
export const configHomeViolations = (
  paths: readonly string[],
  read: (path: string) => string,
): readonly string[] =>
  paths.flatMap((path) => {
    const name = baseName(path);
    if (name === 'package.json') {
      return packageViolations(path, read(path));
    }
    if (isEslintFile(name)) {
      return path === ESLINT_HOME
        ? []
        : [`TS-TOOL-4: ${path} is a second ESLint config. Fix: move its rules into ${ESLINT_HOME}`];
    }
    return isPrettierFile(name)
      ? [
          `TS-TOOL-4: ${path} is a second Prettier config. Fix: delete it, ${PRETTIER_HOME} is the one`,
        ]
      : [];
  });

/** A repo file's text, for `configHomeViolations` over the real tree. */
export const repoText =
  (root: string) =>
  (path: string): string =>
    ts.sys.readFile(join(root, path)) ?? '';

/** TS-TOOL-4: each key of a Prettier config text that is no Prettier option (Prettier itself only warns and exits 0). */
export const unknownPrettierOptions = async (text: string): Promise<readonly string[]> => {
  const json = parseObject(text);
  if (json === undefined) {
    return [unreadable(PRETTIER_HOME)];
  }
  const known = (await getSupportInfo()).options.map((option) => option.name);
  return Object.keys(json)
    .filter((key) => !known.includes(key) && !CONFIG_KEYS.some((k) => k === key))
    .map(
      (key) =>
        `TS-TOOL-4: ${PRETTIER_HOME} sets ${key}, which is no Prettier option. Fix: delete it or correct its name`,
    );
};

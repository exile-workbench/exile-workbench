// TS-TOOL-9 and TS-TOOL-10: the repo's package.json files and pnpm-workspace.yaml read as data, and the pin checks over them.
// TS-TOOL-4: the extends chain of each tsconfig.json, read from disk.
// eslint-disable-next-line no-restricted-imports -- the package.json and tsconfig files on disk are the subject of these checks
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import ts from 'typescript';

export type PackageJson = {
  readonly path: string;
  readonly deps: Readonly<Record<string, string>>;
  readonly engines: Readonly<Record<string, string>>;
  readonly packageManager: string | undefined;
  readonly version: string | undefined;
};

export type Workspace = {
  readonly catalog: Readonly<Record<string, string>>;
  /** The named catalogs under `catalogs:`, each read by name (`catalog:<name>`). */
  readonly catalogs: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly overrides: Readonly<Record<string, string>>;
};

const DEP_KEYS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
] as const;
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;
const EXACT_ALIAS = /^npm:\S+@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;

const stringRecord = (value: unknown): Record<string, string> =>
  typeof value === 'object' && value !== null
    ? Object.fromEntries(
        Object.entries(value).flatMap(([key, entry]) =>
          typeof entry === 'string' ? [[key, entry]] : [],
        ),
      )
    : {};

const readPackage = (root: string, path: string): PackageJson => {
  // eslint-disable-next-line no-restricted-properties -- packages/config has no contracts dependency, each field is narrowed by stringRecord
  const parsed: unknown = JSON.parse(readFileSync(join(root, path), 'utf8'));
  const record = typeof parsed === 'object' && parsed !== null ? parsed : {};
  const field = (key: string): unknown => Object.entries(record).find(([k]) => k === key)?.[1];
  const text = (key: string): string | undefined => {
    const value = field(key);
    return typeof value === 'string' ? value : undefined;
  };
  return {
    path,
    deps: Object.fromEntries(DEP_KEYS.flatMap((key) => Object.entries(stringRecord(field(key))))),
    engines: stringRecord(field('engines')),
    packageManager: text('packageManager'),
    version: text('version'),
  };
};

// Workspace packages nested below an `apps/*` member (pnpm-workspace.yaml names each).
const NESTED = ['apps/daemon/hub/package.json'] as const;

/** The root package.json, every `apps/*` and `packages/*` one under `root`, and the nested ones. */
export const readPackages = (root: string): readonly PackageJson[] => {
  const members = ['apps', 'packages'].flatMap((dir) =>
    existsSync(join(root, dir))
      ? readdirSync(join(root, dir)).map((name) => `${dir}/${name}/package.json`)
      : [],
  );
  return ['package.json', ...members, ...NESTED]
    .filter((path) => existsSync(join(root, path)))
    .map((path) => readPackage(root, path));
};

const unquote = (text: string): string => text.replace(/^['"]|['"]$/gu, '');

// The lines indented under `<indent><name>:`, up to the next line at that indent or less.
const block = (lines: readonly string[], name: string, indent: string): readonly string[] => {
  const start = lines.findIndex((line) => line === `${indent}${name}:`);
  const body = start === -1 ? [] : lines.slice(start + 1);
  const end = body.findIndex((line) => line.trim() !== '' && !line.startsWith(`${indent}  `));
  return end === -1 ? body : body.slice(0, end);
};

// The `key: value` lines of a block at `indent`.
const entries = (lines: readonly string[], indent: string): Record<string, string> =>
  Object.fromEntries(
    lines.flatMap((line) => {
      const [key, ...value] = line.trim().split(': ');
      return line.startsWith(indent) && key !== undefined && value.length > 0
        ? [[unquote(key), unquote(value.join(': '))]]
        : [];
    }),
  );

// The `key: value` lines indented under a top-level `<section>:` of pnpm-workspace.yaml.
const section = (lines: readonly string[], name: string): Record<string, string> =>
  entries(block(lines, name, ''), '  ');

// Each `  <name>:` under `catalogs:`, read as its own section.
const namedCatalogs = (lines: readonly string[]): Record<string, Record<string, string>> => {
  const body = block(lines, 'catalogs', '');
  const names = body.flatMap((line) => {
    const match = /^ {2}([^\s:]+):\s*$/u.exec(line);
    return match?.[1] === undefined ? [] : [unquote(match[1])];
  });
  return Object.fromEntries(names.map((name) => [name, entries(block(body, name, '  '), '    ')]));
};

export const readWorkspace = (root: string): Workspace => {
  const lines = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8').split(/\r?\n/u);
  return {
    catalog: section(lines, 'catalog'),
    catalogs: namedCatalogs(lines),
    overrides: section(lines, 'overrides'),
  };
};

// `catalog:` or `catalog:<name>` for a catalog the workspace declares.
const fromCatalog = (spec: string, workspace: Workspace): boolean =>
  spec === 'catalog:' ||
  (spec.startsWith('catalog:') && Object.hasOwn(workspace.catalogs, spec.slice('catalog:'.length)));

const exact = (spec: string): boolean =>
  spec.startsWith('workspace:') || EXACT.test(spec) || EXACT_ALIAS.test(spec);

/** TS-TOOL-9: a spec that is not an exact version, and a name two packages list without the catalog. */
export const pinViolations = (
  packages: readonly PackageJson[],
  workspace: Workspace,
): readonly string[] => {
  const inexact = packages.flatMap((pkg) =>
    Object.entries(pkg.deps)
      .filter(([, spec]) => !fromCatalog(spec, workspace) && !exact(spec))
      .map(([name, spec]) => `inexact: ${pkg.path} ${name} ${spec}`),
  );
  const inexactCatalog = [
    ...Object.entries({ ...workspace.catalog, ...workspace.overrides }),
    ...Object.values(workspace.catalogs).flatMap((catalog) => Object.entries(catalog)),
  ]
    .filter(([, spec]) => !exact(spec))
    .map(([name, spec]) => `inexact: pnpm-workspace.yaml ${name} ${spec}`);
  const uses = packages.flatMap((pkg) =>
    Object.entries(pkg.deps)
      .filter(([, spec]) => !spec.startsWith('catalog:') && !spec.startsWith('workspace:'))
      .map(([name, spec]) => ({ key: `${name} ${spec}`, path: pkg.path })),
  );
  // The same name at the same spec in two packages is one version used twice: the catalog holds it.
  const shared = [...new Set(uses.map((use) => use.key))].flatMap((key) => {
    const paths = uses.filter((use) => use.key === key).map((use) => use.path);
    return paths.length > 1 ? [`not-in-catalog: ${key} in ${paths.join(', ')}`] : [];
  });
  return [...inexact, ...inexactCatalog, ...shared];
};

/** TS-TOOL-10: the root package.json pins Node 24 in `engines` and pnpm in `packageManager`. */
export const toolchainViolations = (root: PackageJson | undefined): readonly string[] => [
  ...(root?.engines['node'] !== undefined && /\b24\b/u.test(root.engines['node'])
    ? []
    : ['engines.node does not name Node 24']),
  ...(root?.packageManager !== undefined && /^pnpm@\d+\.\d+\.\d+/u.test(root.packageManager)
    ? []
    : ['packageManager does not pin pnpm@<version>']),
];

const BASE = /^packages\/config\/tsconfig\/(?:base|package|app|vue)\.json$/u;
const PACKAGE_PREFIX = '@exile-workbench/config/';
// A chain longer than this is a cycle or a maze: either way it is named, never followed forever.
const MAX_CHAIN = 8;

type Extends = { readonly targets: readonly string[] } | { readonly broken: string };

const asList = (value: unknown): readonly unknown[] => {
  if (typeof value === 'string') {
    return [value];
  }
  return Array.isArray(value) ? value : [];
};

/** The top-level `extends` of a tsconfig, read as TypeScript reads it (JSONC): its targets, or why it has none. */
const extendsOf = (root: string, rel: string): Extends => {
  const read = ts.readConfigFile(join(root, rel), (path) => ts.sys.readFile(path));
  if (read.error !== undefined) {
    return {
      broken: `${rel} does not parse: ${ts.flattenDiagnosticMessageText(read.error.messageText, ' ')}`,
    };
  }
  const config: unknown = read.config;
  const value: unknown =
    typeof config === 'object' && config !== null && 'extends' in config
      ? config.extends
      : undefined;
  if (value === undefined) {
    return { broken: `${rel} extends nothing` };
  }
  const targets = asList(value);
  const paths = targets.filter((target): target is string => typeof target === 'string');
  return paths.length > 0 && paths.length === targets.length
    ? { targets: paths }
    : { broken: `${rel} has an extends this check cannot read` };
};
const resolveExtends = (from: string, target: string): string =>
  target.startsWith(PACKAGE_PREFIX)
    ? `packages/config/${target.slice(PACKAGE_PREFIX.length)}`
    : posix.join(posix.dirname(from), target);

/** Why the extends chain from `rel` never reaches a base, or undefined when one of its targets does. */
const chainBreak = (root: string, rel: string, depth: number): string | undefined => {
  const read = extendsOf(root, rel);
  if ('broken' in read) {
    return read.broken;
  }
  const breaks = read.targets.map((target) =>
    targetBreak(root, resolveExtends(rel, target), depth),
  );
  return breaks.includes(undefined) ? undefined : breaks[0];
};

const targetBreak = (root: string, next: string, depth: number): string | undefined => {
  if (!existsSync(join(root, next))) {
    return `${next} is missing`;
  }
  if (BASE.test(next)) {
    return undefined;
  }
  return depth >= MAX_CHAIN
    ? `the chain passes ${String(MAX_CHAIN)} files`
    : chainBreak(root, next, depth + 1);
};
/** TS-TOOL-4: every handed tsconfig reaches a base of `packages/config/tsconfig/` through its extends chain. */
export const tsconfigBaseViolations = (
  root: string,
  configs: readonly string[],
): readonly string[] =>
  configs.flatMap((rel) => {
    const broken = chainBreak(root, rel, 1);
    return broken === undefined
      ? []
      : [
          `TS-TOOL-4: ${rel} reaches no base (${broken}). Fix: extend packages/config/tsconfig/base.json, package.json, app.json or vue.json`,
        ];
  });

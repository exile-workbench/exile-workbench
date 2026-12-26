// The parts of this tree that have a repository of their own (parts/): a list names no path that is gone, and a part installs the versions this tree does.
import { join, matchesGlob, posix } from 'node:path';
import ts from 'typescript';
import { EXTENSION_START, npmClosure } from '../../../scripts/pack/licences.mjs';
import { partList } from '../../../scripts/parts/list.mjs';
import { repoText } from './config-homes.ts';
import { readPackages, readWorkspace, type PackageJson, type Workspace } from './toolchain.ts';

const LOCK = 'pnpm-lock.yaml';

/** What a repository installs: its manifests, its workspace file and its lockfile's text. */
export type Installs = {
  readonly packages: readonly PackageJson[];
  readonly workspace: Workspace;
  readonly lock: string;
};

/** Every part with a list, every one with a folder, and those that install something. */
export const partsOf = (
  files: readonly string[],
): Readonly<Record<'listed' | 'folders' | 'installed', readonly string[]>> => {
  const named = (pattern: RegExp): readonly string[] => [
    ...new Set(files.flatMap((file) => pattern.exec(file)?.[1] ?? [])),
  ];
  return {
    listed: named(/^parts\/([^/]+)\.json$/u),
    folders: named(/^parts\/([^/]+)\//u),
    installed: named(/^parts\/([^/]+)\/package\.json$/u),
  };
};

/** A tree on disk and every file of it. */
export type Tree = { readonly root: string; readonly files: readonly string[] };

/** Each path of a part's list that this tree no longer holds. A file of a submodule is looked for where the submodule is filled. */
export const missingPaths = ({ root, files }: Tree, part: string): readonly string[] => {
  const read = repoText(root);
  const list = partList(read(`parts/${part}.json`), part);
  const has = (path: string): boolean =>
    ts.sys.fileExists(join(root, path)) || ts.sys.directoryExists(join(root, path));
  const vendors = [...Object.keys(list.vendorFiles), ...list.submodules];
  const modules = read('.gitmodules').split(/\r?\n/u);
  const vendored = Object.entries(list.vendorFiles)
    .filter(([vendor]) => has(`${vendor}/.git`))
    .flatMap(([vendor, paths]) => paths.map((path) => `${vendor}/${path}`));
  return [
    ...[...list.take, ...vendored].filter((path) => !has(path)),
    ...Object.keys(list.leave).filter(
      (glob) => !files.some((file) => file.startsWith(`${glob}/`) || matchesGlob(file, glob)),
    ),
    ...vendors.filter((path) => !modules.includes(`\tpath = ${path}`)),
  ].map(
    (path) => `parts/${part}.json names ${path}, which is not here. Fix: correct or drop the line`,
  );
};

/** Each part whose list names a repository another one has, or not the one its package.json does. */
export const repositoryDrift = (root: string, listed: readonly string[]): readonly string[] => {
  const read = repoText(root);
  const named = listed.map((part) => {
    const { repository, build } = partList(read(`parts/${part}.json`), part);
    return { part, repository, build };
  });
  return named.flatMap(({ part, repository, build }) => [
    ...named
      .filter((other) => other.part !== part && other.repository === repository)
      .map((other) => `parts/${part}.json: ${repository} is the repository of ${other.part}`),
    ...(build && !read(`parts/${part}/package.json`).includes(`"url": "git+${repository}"`)
      ? [`parts/${part}/package.json names another repository than ${repository}`]
      : []),
  ]);
};

/** What a part puts into its build, by the folder of its program. */
const STARTS = Object.freeze({
  'exile-workbench-extension': EXTENSION_START,
  'path-of-building-mcp': { dir: 'apps/pob-mcp', bundled: [] },
});
const isStart = (part: string): part is keyof typeof STARTS => part in STARTS;

type Licensed = { readonly name: string; readonly licence: string | null };

/** The npm packages a built part holds. */
export const npmOf = (root: string, part: string): readonly Licensed[] => {
  if (!isStart(part)) {
    throw new Error(`${part} has no row in STARTS of packages/config/fitness/parts.ts`);
  }
  return npmClosure(root, [STARTS[part]]);
};

const NPM_ROW = /npmjs\.com\/package\//u;

/** Each npm package a part's THIRD_PARTY.md does not name in a row with its licence, and each it names that the part does not hold. */
export const licenceDrift = (
  part: string,
  held: readonly Licensed[],
  text: string,
): readonly string[] => {
  const file = `parts/${part}/THIRD_PARTY.md`;
  const rows = text.split(/\r?\n/u).filter((line) => line.startsWith('|'));
  const names = new Set(held.map(({ name }) => name));
  const isIn = (row: string, name: string): boolean =>
    [`\`${name}\``, `[${name}]`].some((form) => row.toLowerCase().includes(form));
  const listed = rows
    .filter((row) => NPM_ROW.test(row))
    .flatMap((row) => [...row.matchAll(/`([^`]+)`/gu)].map((found) => found[1] ?? ''));
  return [
    ...held
      .filter(
        ({ name, licence }) => !rows.some((row) => isIn(row, name) && row.includes(licence ?? '')),
      )
      .map(
        ({ name, licence }) => `${file}: no row names ${name} with ${String(licence)}. Fix: add it`,
      ),
    ...listed
      .filter((name) => !names.has(name))
      .map((name) => `${file}: ${name} is not in the build. Fix: drop it`),
  ];
};

export const installsOf = (root: string): Installs => ({
  packages: readPackages(root),
  workspace: readWorkspace(root),
  lock: repoText(root)(LOCK),
});

/** The lines of a lockfile under a top-level key, of each of its documents: the first one is about pnpm itself. */
const section = (lock: string, name: string): string =>
  [...lock.matchAll(new RegExp(String.raw`^${name}:\n((?:(?: .*)?\n)*)`, 'gmu'))]
    .map((found) => found[1] ?? '')
    .join('');

const lockedPackages = (lock: string): readonly string[] =>
  [...section(lock, 'packages').matchAll(/^ {2}'?([^\s'][^']*?)'?:$/gmu)].map((m) => m[1] ?? '');

/** What a lockfile holds each workspace package to: `<package> <dependency> <specifier>`. */
const lockedSpecifiers = (lock: string): readonly string[] => {
  const rows: string[] = [];
  let importer = '';
  let name = '';
  for (const line of section(lock, 'importers').split('\n')) {
    importer = /^ {2}(\S+):$/u.exec(line)?.[1] ?? importer;
    name = /^ {6}'?([^\s':]+)'?:$/u.exec(line)?.[1] ?? name;
    const specifier = /^ {8}specifier: (.+)$/u.exec(line)?.[1];
    if (specifier !== undefined) {
      rows.push(`${importer} ${name} ${specifier}`);
    }
  }
  return rows;
};

/** One version of a part: where it stands, and what this tree has under the same name. */
type Row = {
  readonly file: string;
  readonly name: string;
  readonly own: string;
  readonly tree: string | undefined;
};

const rowsOf = (
  file: string,
  own: Readonly<Record<string, string>>,
  treeHas: (name: string) => string | undefined,
): readonly Row[] =>
  Object.entries(own).map(([name, value]) => ({ file, name, own: value, tree: treeHas(name) }));

const rootOf = (of: Installs): PackageJson | undefined =>
  of.packages.find((pkg) => pkg.path === 'package.json');

const versionsOf = (part: Installs, tree: Installs): readonly Row[] => {
  const own = rootOf(part);
  const held = rootOf(tree);
  const { catalog, overrides } = tree.workspace;
  const yaml = 'pnpm-workspace.yaml';
  const treeSpecs = (name: string): readonly string[] =>
    tree.packages.flatMap((pkg) => pkg.deps[name] ?? []);
  const pnpm = { packageManager: own?.packageManager ?? 'none' };
  // What a part builds shows the version of its root package.json, as here.
  const version = { version: own?.version ?? 'none' };
  return [
    ...rowsOf(yaml, part.workspace.catalog, (name) => catalog[name]),
    ...rowsOf(yaml, part.workspace.overrides, (name) => overrides[name]),
    ...rowsOf('package.json', own?.engines ?? {}, (name) => held?.engines[name]),
    ...rowsOf('package.json', pnpm, () => held?.packageManager),
    ...rowsOf('package.json', version, () => held?.version),
    ...part.packages.flatMap((pkg) =>
      rowsOf(pkg.path, pkg.deps, (name) => {
        const specs = treeSpecs(name);
        return specs.find((spec) => spec === pkg.deps[name]) ?? specs[0];
      }),
    ),
  ];
};

const importerOf = (row: string): string => row.slice(0, row.indexOf(' '));

/** The packages of a part whose manifest is this tree's own must be locked to what it asks for here. */
const staleSpecifiers = (own: Installs, tree: Installs): readonly string[] => {
  const written = new Set(own.packages.map((pkg) => posix.dirname(pkg.path)));
  const importers = new Set(lockedSpecifiers(own.lock).map(importerOf));
  const shared = (lock: string): readonly string[] =>
    lockedSpecifiers(lock).filter(
      (row) => importers.has(importerOf(row)) && !written.has(importerOf(row)),
    );
  const held = shared(own.lock);
  const wanted = shared(tree.lock);
  return [
    ...held.filter((row) => !wanted.includes(row)),
    ...wanted.filter((row) => !held.includes(row)),
  ];
};

/** Each version of a part that is not this tree's, and a lockfile that does not follow. */
export const partDrift = (part: string, own: Installs, tree: Installs): readonly string[] => {
  const relock = `node scripts/parts/relock.mjs ${part}`;
  const packages = new Set(lockedPackages(tree.lock));
  return [
    ...versionsOf(own, tree)
      .filter((row) => row.tree !== row.own)
      .map((row) => {
        const fix = row.tree === undefined ? 'drop it' : `write ${row.tree}`;
        return `parts/${part}/${row.file}: ${row.name} is ${row.own}, this tree has ${row.tree ?? 'none'}. Fix: ${fix}, then ${relock}`;
      }),
    ...[
      ...lockedPackages(own.lock).filter((name) => !packages.has(name)),
      ...staleSpecifiers(own, tree),
    ].map(
      (row) => `parts/${part}/${LOCK}: ${row} differs from ${LOCK} of this tree. Fix: ${relock}`,
    ),
  ];
};

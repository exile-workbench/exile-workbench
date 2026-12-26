// TS-MOD-16: a module's store folder names only its own tables (module-tables.ts, S5 R5); a read of another module's table is an exact, reasoned entry.
// The store is the one place a query lives (TS-DATA-4, TS-DATA-5). Its module folders are read; its shared folders (writer,
// archive, exports, snapshots) serve every module and are listed by name with a reason, and an unlisted folder fails.
// Every string and template text of a non-test source file is split into words, so a Kysely `selectFrom('x as y')` and a raw
// SQL string both count; comments never do (read with the TypeScript compiler API, as module-shape.ts reads an index).
import { join, relative } from 'node:path';
import ts from 'typescript';

const MODULE_TABLES_FILE = 'packages/store/src/generated/module-tables.ts';
const STORE_SRC = 'packages/store/src';

/** Store folders named otherwise than their module (S5's first folders); every other module folder carries its module's name. */
const FOLDER_OWNER = { pricing: 'price', meta: 'store' } as const;

const renamedOwner = (folder: string): string | undefined =>
  Object.entries(FOLDER_OWNER).find(([name]) => name === folder)?.[1];

/** A store folder no module owns (the writer, the archive, the exports), and why it serves every module. */
export type SharedFolder = { readonly folder: string; readonly reason: string };

/** One reasoned read of another module's table: the file, the table and why (a spec line). */
export type ForeignRead = {
  readonly file: string;
  readonly table: string;
  readonly reason: string;
};

const parse = (path: string, text: string): ts.SourceFile =>
  ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);

const stringText = (node: ts.Node): string | undefined =>
  ts.isStringLiteral(node) ||
  ts.isNoSubstitutionTemplateLiteral(node) ||
  ts.isTemplateHead(node) ||
  ts.isTemplateMiddle(node) ||
  ts.isTemplateTail(node)
    ? node.text
    : undefined;

/** The texts of every string literal and template part of one source file. */
const stringTexts = (source: ts.SourceFile): readonly string[] => {
  const texts: string[] = [];
  const visit = (node: ts.Node): void => {
    const text = stringText(node);
    if (text !== undefined) {
      texts.push(text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return texts;
};

const propertyName = (name: ts.PropertyName): string | undefined =>
  ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined;

const unwrapAs = (node: ts.Expression | undefined): ts.Expression | undefined =>
  node !== undefined && ts.isAsExpression(node) ? node.expression : node;

/** The `MODULE_TABLES = {...}` object literal of the generated file, if any. */
const moduleTablesObject = (source: ts.SourceFile): ts.ObjectLiteralExpression | undefined =>
  source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .filter((d) => ts.isIdentifier(d.name) && d.name.text === 'MODULE_TABLES')
    .map((d) => unwrapAs(d.initializer))
    .find((init): init is ts.ObjectLiteralExpression =>
      init === undefined ? false : ts.isObjectLiteralExpression(init),
    );

/** Table -> owning module, read from the generated `MODULE_TABLES` object of `root`. No table read is "did not run" (a throw). */
export const tableOwners = (root: string): ReadonlyMap<string, string> => {
  const text = ts.sys.readFile(join(root, MODULE_TABLES_FILE));
  const object =
    text === undefined ? undefined : moduleTablesObject(parse(MODULE_TABLES_FILE, text));
  const owners = new Map<string, string>();
  for (const property of object?.properties.filter(ts.isPropertyAssignment) ?? []) {
    const owner = propertyName(property.name);
    if (owner === undefined || !ts.isArrayLiteralExpression(property.initializer)) {
      continue;
    }
    for (const table of property.initializer.elements.filter(ts.isStringLiteral)) {
      owners.set(table.text, owner);
    }
  }
  if (owners.size === 0) {
    throw new Error(
      `TS-MOD-16 did not run: no MODULE_TABLES table read from ${MODULE_TABLES_FILE}`,
    );
  }
  return owners;
};

/** Each store folder that belongs to a module, with that module's name. */
export const moduleStoreFolders = (
  root: string,
  owners: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> => {
  const modules = new Set(owners.values());
  const folders = new Map<string, string>();
  for (const name of ts.sys.getDirectories(join(root, STORE_SRC))) {
    const owner = renamedOwner(name) ?? (modules.has(name) ? name : undefined);
    if (owner !== undefined) {
      folders.set(name, owner);
    }
  }
  return folders;
};

const WORD = /[a-z_][a-z0-9_]*/gu;

/** The repo-relative non-test source files of one store folder. */
const sourceFiles = (root: string, folder: string): readonly string[] =>
  ts.sys
    .readDirectory(join(root, STORE_SRC, folder), ['.ts'])
    .filter((path) => !path.endsWith('.test.ts') && !path.endsWith('.d.ts'))
    .map((path) => relative(root, path).replaceAll('\\', '/'));

/** Every `file\ttable` pair where a module store folder's file names a table another module owns. */
const foreignNames = (root: string, owners: ReadonlyMap<string, string>): readonly string[] => {
  const found = new Set<string>();
  for (const [folder, owner] of moduleStoreFolders(root, owners)) {
    for (const file of sourceFiles(root, folder)) {
      const words = stringTexts(parse(file, ts.sys.readFile(join(root, file)) ?? '')).flatMap(
        (text) => text.match(WORD) ?? [],
      );
      for (const word of words) {
        const tableOwner = owners.get(word);
        if (tableOwner !== undefined && tableOwner !== owner) {
          found.add(`${file}\t${word}`);
        }
      }
    }
  }
  return [...found];
};

const pairOf = (entry: ForeignRead): string => `${entry.file}\t${entry.table}`;

/**
 * Every store folder that is neither a module's nor listed in `shared` (it would be skipped unseen), and every `shared`
 * entry that is no such folder any more.
 */
const folderViolations = (
  root: string,
  owners: ReadonlyMap<string, string>,
  shared: readonly SharedFolder[],
): readonly string[] => {
  const modules = moduleStoreFolders(root, owners);
  const folders = ts.sys.getDirectories(join(root, STORE_SRC));
  const listed = shared.map((entry) => entry.folder);
  return [
    ...folders
      .filter((name) => !modules.has(name) && !listed.includes(name))
      .map(
        (name) =>
          `TS-MOD-16: ${STORE_SRC}/${name} is neither a module's store folder nor in SHARED_STORE_FOLDERS. Fix: name it after its module, or list it with the reason it serves every module`,
      ),
    ...listed
      .filter((name) => !folders.includes(name) || modules.has(name))
      .map(
        (name) =>
          `TS-MOD-16: SHARED_STORE_FOLDERS lists ${name}, which is no shared store folder. Fix: delete the entry`,
      ),
  ];
};

/**
 * TS-MOD-16: every store folder unaccounted for, one line per file of a module store folder naming another module's
 * table that `allowed` does not list, and one per `allowed` or `shared` entry that is stale (a stale entry would let a
 * later read in unseen).
 */
export const tableOwnershipViolations = (
  root: string,
  allowed: readonly ForeignRead[],
  shared: readonly SharedFolder[],
): readonly string[] => {
  const owners = tableOwners(root);
  const found = foreignNames(root, owners);
  const listed = new Set(allowed.map(pairOf));
  const foundSet = new Set(found);
  return [
    ...folderViolations(root, owners, shared),
    ...found
      .filter((pair) => !listed.has(pair))
      .map((pair) => {
        const [file = '', table = ''] = pair.split('\t');
        return `TS-MOD-16: ${file} names ${table}, a table of module ${owners.get(table) ?? '?'}. Fix: take the rows through that module's store API, or name the read in FOREIGN_READS with its spec line`;
      }),
    ...allowed
      .filter((entry) => !foundSet.has(pairOf(entry)))
      .map(
        (entry) =>
          `TS-MOD-16: FOREIGN_READS lists ${entry.file} naming ${entry.table}, which it no longer names. Fix: delete the entry`,
      ),
  ];
};

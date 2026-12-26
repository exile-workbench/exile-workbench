// TS-SHAPE-17: a class inherits at most one level (`extends Error` counts as one). Type-aware: each class's base chain is
// read through the TypeScript checker, so a base imported from another file, re-exported through an index or reached
// through a mixin's intersection counts. Only files whose text names both `class` and `extends` are parsed; of those,
// only the ones whose syntax tree holds a class with an `extends` clause become the program's roots. A package is never
// loaded (node_modules was 1479 of the program's 1922 files, and most of the test's time). Not read: `.vue`
// files (their `<script setup>` blocks hold no classes today, and a class there needs the Vue compiler to reach).
import { join, sep } from 'node:path';
import ts from 'typescript';
import type { TreeFile } from './local-modules.ts';
import { repoFiles } from './test-files-colocated.ts';

const SOURCE = /\.(?:[cm]?[jt]s)$/u;
const MAX_DEPTH = 1;
// Other rules' planted fixtures, and build output (the gitignored EE2 and APT bundles in packages/game-data/generated).
const NOT_READ = /(?:^|\/)(?:fixtures|generated)\//u;
const FIX = 'Fix: compose, or model the variants as a union';

// A relative import, or one of the workspace's own packages.
const OURS = /^(?:\.|@exile-workbench\/)/u;

const OPTIONS = {
  allowJs: true,
  checkJs: false,
  noEmit: true,
  skipLibCheck: true,
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  allowImportingTsExtensions: true,
  types: [],
  lib: ['lib.esnext.d.ts'],
} as const satisfies ts.CompilerOptions;

const kindOf = (path: string): ts.ScriptKind =>
  /\.[cm]?js$/u.test(path) ? ts.ScriptKind.JS : ts.ScriptKind.TS;

const isClassLike = (node: ts.Node): node is ts.ClassLikeDeclaration =>
  ts.isClassDeclaration(node) || ts.isClassExpression(node);

const extendsSomething = (node: ts.ClassLikeDeclaration): boolean =>
  node.heritageClauses?.some((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword) ?? false;

/** Every class with an `extends` clause in one syntax tree, nested ones included. */
const extendingClasses = (file: ts.SourceFile): readonly ts.ClassLikeDeclaration[] => {
  const found: ts.ClassLikeDeclaration[] = [];
  const visit = (node: ts.Node): void => {
    if (isClassLike(node) && extendsSomething(node)) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
};

/** The repo's own sources (tests included) whose text could hold a class with a base; fixtures are other rules' plants. */
export const classSources = (root: string): readonly TreeFile[] =>
  repoFiles(root)
    .filter((path) => SOURCE.test(path) && !path.endsWith('.d.ts') && !NOT_READ.test(path))
    .map((path) => ({ path, text: ts.sys.readFile(join(root, path)) ?? '' }))
    .filter((file) => /\bclass\b/u.test(file.text) && /\bextends\b/u.test(file.text));

// A handed file is served from its text; every other path (the default libs, imported sources) from disk.
const hostOver = (files: ReadonlyMap<string, string>): ts.CompilerHost => {
  const disk = ts.createCompilerHost(OPTIONS);
  const cache = ts.createModuleResolutionCache(disk.getCurrentDirectory(), (name) =>
    disk.getCanonicalFileName(name),
  );
  const handed = (name: string): string | undefined => files.get(ts.sys.resolvePath(name));
  const host: ts.CompilerHost = {
    ...disk,
    fileExists: (name) => handed(name) !== undefined || disk.fileExists(name),
    readFile: (name) => handed(name) ?? disk.readFile(name),
    // Module resolution asks for a planted file's folder before the file itself.
    directoryExists: (name) =>
      [...files.keys()].some((path) => path.startsWith(`${ts.sys.resolvePath(name)}${sep}`)) ||
      (disk.directoryExists?.(name) ?? true),
    getSourceFile: (name, version, onError) => {
      const text = handed(name);
      return text === undefined
        ? disk.getSourceFile(name, version, onError)
        : ts.createSourceFile(name, text, version, true, kindOf(name));
    },
  };
  return {
    ...host,
    resolveModuleNameLiterals: (literals, from) =>
      literals.map(({ text }) =>
        OURS.test(text)
          ? ts.resolveModuleName(text, from, OPTIONS, host, cache)
          : { resolvedModule: undefined },
      ),
  };
};

/** Declared in the repo's own sources: not a default lib file, nothing under node_modules. */
const isOurs = (program: ts.Program, type: ts.Type): boolean =>
  (type.getSymbol()?.getDeclarations() ?? []).some((declaration) => {
    const file = declaration.getSourceFile();
    return (
      !program.isSourceFileDefaultLibrary(file) &&
      !program.isSourceFileFromExternalLibrary(file) &&
      !file.fileName.includes('/node_modules/')
    );
  });

/** The name a base expression starts from: `Lib` of `Lib.Base`, `mixin` of `mixin(Base)`. */
const rootName = (base: ts.Expression): ts.Expression =>
  ts.isCallExpression(base) || ts.isPropertyAccessExpression(base)
    ? rootName(base.expression)
    : base;

/**
 * The levels of a class whose base has no type, since its package or the DOM is not loaded: 1 for their own class or
 * factory, 2 for our mixin over one (the mixin's class and what it extends).
 */
const unreadLevels = (checker: ts.TypeChecker, symbol: ts.Symbol | undefined): number =>
  Math.max(
    0,
    ...(symbol?.getDeclarations() ?? [])
      .filter(isClassLike)
      .flatMap((node) => node.heritageClauses ?? [])
      .filter((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword)
      .flatMap((clause) => clause.types.map((base) => base.expression))
      .filter((base) => (checker.getTypeAtLocation(base).flags & ts.TypeFlags.Any) !== 0)
      .map((base) => {
        const named = checker.getSymbolAtLocation(rootName(base));
        const imported = named !== undefined && (named.flags & ts.SymbolFlags.Alias) !== 0;
        const origin = imported ? checker.getAliasedSymbol(named) : named;
        return origin?.getDeclarations() === undefined ? 1 : 2;
      }),
  );

/**
 * The base-class levels of our own code above `type`: 0 for no base, the deepest of an intersection's parts. A library
 * or built-in base (`Error`, `TypeError`, a node stream) counts as one level and is not followed: its own chain is the
 * library's, not ours to flatten.
 */
const depthOf = (program: ts.Program, type: ts.Type, seen: ReadonlySet<ts.Type>): number => {
  if (seen.has(type)) {
    return 0;
  }
  const checker = program.getTypeChecker();
  const next = new Set([...seen, type]);
  if (type.isIntersection()) {
    return Math.max(
      0,
      ...type.types.map((part) => (isOurs(program, part) ? depthOf(program, part, next) : 0)),
    );
  }
  // A generic base (`extends Box<string>`) is a reference to its class: its chain is the declared class's.
  const symbol = type.getSymbol();
  const declared =
    symbol !== undefined && (symbol.flags & ts.SymbolFlags.Class) !== 0
      ? checker.getDeclaredTypeOfSymbol(symbol)
      : type;
  const bases = declared.isClassOrInterface() ? checker.getBaseTypes(declared) : [];
  return bases.length === 0
    ? unreadLevels(checker, symbol)
    : 1 +
        Math.max(
          ...bases.map((base) =>
            base.isIntersection() || isOurs(program, base) ? depthOf(program, base, next) : 0,
          ),
        );
};

const classType = (checker: ts.TypeChecker, node: ts.ClassLikeDeclaration): ts.Type => {
  const symbol =
    node.name === undefined
      ? checker.getTypeAtLocation(node).getSymbol()
      : checker.getSymbolAtLocation(node.name);
  return symbol === undefined
    ? checker.getTypeAtLocation(node)
    : checker.getDeclaredTypeOfSymbol(symbol);
};

/** A class expression's name: its own, else the variable it is assigned to. */
const nameOf = (node: ts.ClassLikeDeclaration): string => {
  if (node.name !== undefined) {
    return node.name.text;
  }
  return ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)
    ? node.parent.name.text
    : '(anonymous class)';
};

const absolute = (root: string, file: TreeFile): string =>
  ts.sys.resolvePath(join(root, file.path));

/**
 * TS-SHAPE-17: one line per class of `files` (repo-relative, read against `root`) whose base chain is deeper than one
 * level, with its depth.
 */
export const inheritanceViolations = (
  root: string,
  files: readonly TreeFile[],
): readonly string[] => {
  const withClasses = files.filter(
    (file) =>
      extendingClasses(
        ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, false, kindOf(file.path)),
      ).length > 0,
  );
  const handed = new Map(files.map((file): [string, string] => [absolute(root, file), file.text]));
  const program = ts.createProgram(
    withClasses.map((file) => absolute(root, file)),
    OPTIONS,
    hostOver(handed),
  );
  const checker = program.getTypeChecker();
  return withClasses.flatMap((file) => {
    const source = program.getSourceFile(absolute(root, file));
    if (source === undefined) {
      return [`TS-SHAPE-17: ${file.path} was not read by the type checker. Fix: check the walk`];
    }
    return extendingClasses(source).flatMap((node) => {
      const depth = depthOf(program, classType(checker, node), new Set());
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      return depth > MAX_DEPTH
        ? [
            `TS-SHAPE-17: ${file.path}:${String(line)} class ${nameOf(node)} inherits ${String(depth)} levels deep. Inheritance deeper than one level. ${FIX}`,
          ]
        : [];
    });
  });
};

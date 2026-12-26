// TS-DATA-6: the TS 6 compiler API reads every export of a store index and names the ones whose declared type reaches a declaration in generated/db.generated.ts.
import { dirname, join } from 'node:path';
import ts from 'typescript';
import { byCodeUnit } from './by-code-unit.ts';

const GENERATED = /(?:^|\/)generated\/db\.generated\.ts$/u;
const LIBRARY = /\/node_modules\//u;
const MAX_DEPTH = 8;

const declaredInGenerated = (symbol: ts.Symbol | undefined): boolean =>
  (symbol?.declarations ?? []).some((d) => GENERATED.test(d.getSourceFile().fileName));

const program = (root: string, entry: string): ts.Program => {
  const configPath = join(root, 'tsconfig.json');
  const read = ts.readConfigFile(configPath, (file) => ts.sys.readFile(file));
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(configPath));
  return ts.createProgram([join(root, entry)], parsed.options);
};

const isObject = (type: ts.Type): type is ts.ObjectType => (type.flags & ts.TypeFlags.Object) !== 0;

const isReference = (type: ts.Type): type is ts.TypeReference => isObject(type) && 'target' in type;

const isGenerated = (type: ts.Type): boolean =>
  declaredInGenerated(type.getSymbol()) || declaredInGenerated(type.aliasSymbol);

const ANONYMOUS = ts.ObjectFlags.Anonymous | ts.ObjectFlags.Mapped;

// A named interface or class declared only under node_modules (Promise, ZodObject, Kysely): a row gets into
// it only through its type arguments, and walking its members to depth 8 is more than the heap holds. A
// library function type or object literal type (a method type, a factory's `{ value: T }`) is walked whole:
// its members are the instantiated ones.
const namedLibrary = (type: ts.Type): boolean => {
  if (isObject(type) && (type.objectFlags & ANONYMOUS) !== 0) {
    return false;
  }
  const declarations = (type.getSymbol() ?? type.aliasSymbol)?.declarations ?? [];
  return (
    declarations.length > 0 && declarations.every((d) => LIBRARY.test(d.getSourceFile().fileName))
  );
};

// The types one step from `type`: union parts, type and alias arguments, signatures, and unless it is a
// named library type its members and index signatures.
const children = (checker: ts.TypeChecker, type: ts.Type): readonly ts.Type[] => {
  const parts = type.isUnionOrIntersection() ? type.types : [];
  const args = isReference(type) ? checker.getTypeArguments(type) : [];
  const aliasArgs = type.aliasTypeArguments ?? [];
  const signatures = [...type.getCallSignatures(), ...type.getConstructSignatures()].flatMap(
    (s) => [s.getReturnType(), ...s.getParameters().map((p) => checker.getTypeOfSymbol(p))],
  );
  const around = [...parts, ...args, ...aliasArgs, ...signatures];
  if (namedLibrary(type)) {
    return around;
  }
  const members = checker
    .getPropertiesOfType(type)
    .map((property) => checker.getTypeOfSymbol(property));
  const indexed = checker.getIndexInfosOfType(type).map((info) => info.type);
  return [...around, ...members, ...indexed];
};

// Breadth first, one level per depth: each type is judged once, at the least depth any path reaches it, so a
// type also met at the depth cut cannot hide a row a shorter path reaches, whatever the member order.
const reaches = (checker: ts.TypeChecker, root: ts.Type): boolean => {
  const seen = new Set<ts.Type>([root]);
  let level: readonly ts.Type[] = [root];
  for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
    if (level.some(isGenerated)) {
      return true;
    }
    level = level
      .flatMap((type) => children(checker, type))
      .filter((inner) => {
        const fresh = !seen.has(inner);
        seen.add(inner);
        return fresh;
      });
  }
  return level.some(isGenerated);
};

/** The exports of `<root>/<entry>` whose declared type reaches `generated/db.generated.ts`. */
export const generatedLeaks = (root: string, entry: string): readonly string[] => {
  const prog = program(root, entry);
  const checker = prog.getTypeChecker();
  const source = prog.getSourceFile(join(root, entry));
  const module = source === undefined ? undefined : checker.getSymbolAtLocation(source);
  if (module === undefined) {
    throw new Error(`typescript did not read ${entry} under ${root}`);
  }
  return checker
    .getExportsOfModule(module)
    .filter((exported) => {
      const target =
        (exported.flags & ts.SymbolFlags.Alias) === 0
          ? exported
          : checker.getAliasedSymbol(exported);
      const type = checker.getDeclaredTypeOfSymbol(target);
      const valueType = checker.getTypeOfSymbol(target);
      return declaredInGenerated(target) || reaches(checker, type) || reaches(checker, valueType);
    })
    .map((exported) => exported.getName())
    .sort(byCodeUnit);
};

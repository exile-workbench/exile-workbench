// TS-MOD-11: each daemon module folder holds an index.ts that exports exactly one defineModule value, and a README.md.
// The index is read with the TypeScript compiler API (as store-api.ts reads the store), so comments and strings never count.
import { join } from 'node:path';
import ts from 'typescript';
import { MODULES_DIR, moduleNames } from './cruise.ts';

const isDefineModuleCall = (node: ts.Expression | undefined): boolean =>
  node !== undefined &&
  ts.isCallExpression(node) &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === 'defineModule';

const isExported = (statement: ts.VariableStatement): boolean =>
  statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false;

/** The exported `const x = defineModule(...)` declarations of one source text. */
const exportedModules = (path: string, text: string): number =>
  ts
    .createSourceFile(path, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS)
    .statements.filter(ts.isVariableStatement)
    .filter(isExported)
    .flatMap((statement) => statement.declarationList.declarations)
    .filter((declaration) => isDefineModuleCall(declaration.initializer)).length;

const indexViolation = (root: string, name: string): readonly string[] => {
  const text = ts.sys.readFile(join(root, MODULES_DIR, name, 'index.ts'));
  if (text === undefined) {
    return [
      `TS-MOD-11: ${MODULES_DIR}/${name} has no index.ts. Fix: add index.ts exporting one defineModule({...}) value`,
    ];
  }
  const count = exportedModules(`${name}/index.ts`, text);
  return count === 1
    ? []
    : [
        `TS-MOD-11: ${MODULES_DIR}/${name}/index.ts exports ${String(count)} defineModule values. Fix: export exactly one defineModule({...}) value`,
      ];
};

/**
 * TS-MOD-11: one line per module folder under `root` that breaks the shape. The migrations half is another check's:
 * `fullSchemaFolders` throws on a table owner without its folder.
 */
export const moduleShapeViolations = (root: string): readonly string[] =>
  moduleNames(root).flatMap((name) => [
    ...indexViolation(root, name),
    ...(ts.sys.fileExists(join(root, MODULES_DIR, name, 'README.md'))
      ? []
      : [
          `TS-MOD-11: ${MODULES_DIR}/${name} has no README.md. Fix: add one naming what the module owns`,
        ]),
  ]);

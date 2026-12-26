// @layer module. TS-SHAPE-17: no class of the repo inherits more than one level, read type-aware from the repo and planted files.
import { describe, expect, it } from 'vitest';
import { byCodeUnit } from './by-code-unit.ts';
import { repoRoot } from './cruise.ts';
import { classSources, inheritanceViolations } from './max-inheritance-depth.ts';

const FIX = 'Inheritance deeper than one level. Fix: compose, or model the variants as a union';
const PLANTED = 'packages/config/fitness/planted-inheritance';

const planted = (name: string, text: string): { readonly path: string; readonly text: string } => ({
  path: `${PLANTED}/${name}`,
  text,
});

describe('fitness: inheritance at most one level (TS-SHAPE-17)', () => {
  it('no class of the repo inherits more than one level, every class with a base read', () => {
    const files = classSources(repoRoot());
    // A walk that found nothing would pass vacuously: known one-level classes are among the files.
    expect(files.map((file) => file.path)).toEqual(
      expect.arrayContaining(['apps/daemon/src/http/api-error.ts', 'scripts/fetch-node.mjs']),
    );
    expect(inheritanceViolations(repoRoot(), files)).toEqual([]);
  });

  it('a second level in one file, across an import, through a class expression, past a generic default and under a generic base, through a mixin and in a .mjs file is named; extends Error, a generic class over Error, a mixin itself and a class in a string pass', () => {
    const files = [
      planted('base.ts', 'export class Refusal extends Error {}\n'),
      planted(
        'same-file.ts',
        "import { Refusal } from './base.ts';\nexport class Narrow extends Refusal {}\n",
      ),
      planted(
        'across.ts',
        "import { Narrow } from './same-file.ts';\n\nexport class Narrower extends Narrow {}\n",
      ),
      planted(
        'expression.ts',
        "import { Refusal } from './base.ts';\nexport const Named = class extends Refusal {};\n",
      ),
      planted(
        'generic.ts',
        "import { Refusal } from './base.ts';\nexport class Holder<T = {}> extends Refusal {\n  readonly held?: T;\n}\nexport class Box<T> extends Error {\n  readonly held?: T;\n}\nexport class Boxed extends Box<string> {}\n",
      ),
      planted('script.mjs', 'class DidNotRun extends Error {}\nclass Worse extends DidNotRun {}\n'),
      planted(
        'mixin.ts',
        'type Ctor = new (...args: never[]) => object;\nconst Tagged = <T extends Ctor>(B: T) => class extends B { readonly tag = 1; };\nclass Plain {}\nexport class Mixed extends Tagged(Plain) {}\n',
      ),
      planted('string.ts', "export const text = 'class A extends B {} class C extends A {}';\n"),
      // A library's own chain is not ours to flatten: TypeError extends Error, Transform extends Duplex.
      planted(
        'library.ts',
        "import { Transform } from 'node:stream';\nexport class Typed extends TypeError {}\nexport class Lines extends Transform {}\nexport class Typed2 extends Typed {}\n",
      ),
      // A package and the DOM are never loaded: their class is one level, and our mixin over it is still named.
      planted(
        'package.ts',
        "import { Transform } from 'node:stream';\nimport { Kysely } from 'kysely';\ntype Ctor = new (...args: never[]) => object;\nconst Tagged = <T extends Ctor>(B: T) => class extends B { readonly tag = 1; };\nexport class Lines extends Transform {}\nexport class Db extends Kysely<unknown> {}\nexport class Lines2 extends Lines {}\nexport class Box extends HTMLElement {}\nexport class Mixed extends Tagged(Transform) {}\n",
      ),
    ];

    expect(inheritanceViolations(repoRoot(), files).toSorted(byCodeUnit)).toEqual([
      `TS-SHAPE-17: ${PLANTED}/across.ts:3 class Narrower inherits 3 levels deep. ${FIX}`,
      `TS-SHAPE-17: ${PLANTED}/expression.ts:2 class Named inherits 2 levels deep. ${FIX}`,
      `TS-SHAPE-17: ${PLANTED}/generic.ts:2 class Holder inherits 2 levels deep. ${FIX}`,
      `TS-SHAPE-17: ${PLANTED}/generic.ts:8 class Boxed inherits 2 levels deep. ${FIX}`,
      `TS-SHAPE-17: ${PLANTED}/library.ts:4 class Typed2 inherits 2 levels deep. ${FIX}`,
      `TS-SHAPE-17: ${PLANTED}/mixin.ts:4 class Mixed inherits 2 levels deep. ${FIX}`,
      `TS-SHAPE-17: ${PLANTED}/package.ts:7 class Lines2 inherits 2 levels deep. ${FIX}`,
      `TS-SHAPE-17: ${PLANTED}/package.ts:9 class Mixed inherits 2 levels deep. ${FIX}`,
      `TS-SHAPE-17: ${PLANTED}/same-file.ts:2 class Narrow inherits 2 levels deep. ${FIX}`,
      `TS-SHAPE-17: ${PLANTED}/script.mjs:2 class Worse inherits 2 levels deep. ${FIX}`,
    ]);
  });
});

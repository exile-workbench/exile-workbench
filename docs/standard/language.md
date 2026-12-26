# Language: types, shape, errors, async

Rules for every `.ts` and `.vue` file. Format and enforcer kinds: `README.md`. Every tool rule runs at
`error`. A setting not written here is the preset default (`tooling.md`). Review-only rules of these
areas are in `review.md`.

## Types (TS-TYPE)

| ID | Rule | Why | Enforcer | Setting |
|---|---|---|---|---|
| TS-TYPE-1 | Strict mode on everywhere | Null, `this` and catch-variable bugs become compile errors | `tsc:strict` | `true` |
| TS-TYPE-2 | An index read is `T \| undefined` | `rows[0]` on an empty answer is the classic silent crash | `tsc:noUncheckedIndexedAccess` | `true` |
| TS-TYPE-3 | An optional field is absent, never `undefined` | Keeps "missing" and "set to nothing" apart in settings and wire types | `tsc:exactOptionalPropertyTypes` | `true` |
| TS-TYPE-4 | A type-only import is written `import type` | Node type-stripping and the import graph see exactly what runs | `tsc:verbatimModuleSyntax` | `true` |
| TS-TYPE-5 | An overriding member says `override` | A renamed base member breaks the build, not the behaviour | `tsc:noImplicitOverride` | `true` |
| TS-TYPE-6 | No fall-through between `case` clauses | An unended case runs the next case's code | `tsc:noFallthroughCasesInSwitch` | `true` |
| TS-TYPE-7 | Every code path of a function returns | A forgotten branch returns `undefined` silently | `tsc:noImplicitReturns` | `true` |
| TS-TYPE-8 | An index-signature key is read with brackets | `map["key"]` shows the read may miss, `map.key` hides it | `tsc:noPropertyAccessFromIndexSignature` | `true` |
| TS-TYPE-9 | A side-effect import resolves | A typo in `import './setup.js'` is a compile error | `tsc:noUncheckedSideEffectImports` | `true` |
| TS-TYPE-10 | Only erasable syntax: no `enum`, `namespace`, parameter properties, `import =` | Node runs scripts by stripping types (ADR-0007) | `tsc:erasableSyntaxOnly` | `true` |
| TS-TYPE-11 | A package export carries its type explicitly | The public surface is read, not inferred, and declarations build per file | `tsc:isolatedDeclarations` | `true` in `packages/config/tsconfig/package.json` only |
| TS-TYPE-12 | Import paths match the file's casing | Windows resolves a wrong case, CI and the graph do not | `tsc:forceConsistentCasingInFileNames` | `true` |
| TS-TYPE-13 | No `any` | `any` switches the checker off for everything it touches | `eslint:@typescript-eslint/no-explicit-any` | preset |
| TS-TYPE-14 | An `any` value is never assigned | A library `any` (`res.json()`) must pass a zod schema first | `eslint:@typescript-eslint/no-unsafe-assignment` | preset |
| TS-TYPE-15 | No member read on an `any` value | Same leak, one step later | `eslint:@typescript-eslint/no-unsafe-member-access` | preset |
| TS-TYPE-16 | No call of an `any` value | Same leak | `eslint:@typescript-eslint/no-unsafe-call` | preset |
| TS-TYPE-17 | No `any` returned from a typed function | Same leak through a return | `eslint:@typescript-eslint/no-unsafe-return` | preset |
| TS-TYPE-18 | No `any` passed as an argument | Same leak through a call | `eslint:@typescript-eslint/no-unsafe-argument` | preset |
| TS-TYPE-19 | No type assertion. `as const` and `satisfies` are allowed | An assertion is an unchecked claim. Data is parsed, not asserted | `eslint:@typescript-eslint/consistent-type-assertions` | `{ assertionStyle: 'never' }` |
| TS-TYPE-20 | A branded value is never cast into being. The brands are S1's: strings `LeagueId`, `QueryId`, `ListingId`, `CurrencyId`, `ItemHash`, numbers `Chaos`, `Divine`. `Game` is the literal union `'poe1' \| 'poe2'` | A brand anyone can cast is no invariant. TS-TYPE-19 refuses `x as LeagueId` | `eslint:@typescript-eslint/consistent-type-assertions` | as TS-TYPE-19 |
| TS-TYPE-21 | No type predicate (`x is LeagueId`) narrows onto a brand | A predicate mints the brand without its validation | `eslint:no-restricted-syntax` | `TSTypePredicate[typeAnnotation.typeAnnotation.typeName.name=/^(LeagueId\|QueryId\|ListingId\|CurrencyId\|ItemHash\|Chaos\|Divine)$/]` |
| TS-TYPE-22 | `.brand()` is called only in `packages/contracts` | One schema per brand. A second `.brand<'LeagueId'>()` would skip S1's bounds | `eslint:no-restricted-syntax` | `CallExpression[callee.property.name='brand']`, off for `packages/contracts/src/**` |
| TS-TYPE-23 | No non-null assertion `!` | It is an unchecked claim. Narrow with a check instead | `eslint:@typescript-eslint/no-non-null-assertion` | preset |
| TS-TYPE-24 | A `switch` over a union handles every member and has no `default` | A new union member breaks the build at every switch | `eslint:@typescript-eslint/switch-exhaustiveness-check` | `{ considerDefaultExhaustiveForUnions: false, requireDefaultForNonUnion: true, allowDefaultCaseForExhaustiveSwitch: false }` (not in the preset, added) |
| TS-TYPE-25 | A condition is a boolean: no truthiness test on a number or string | `if (price)` treats a price of 0 and an id of `''` as missing | `eslint:@typescript-eslint/strict-boolean-expressions` | `{ allowString: false, allowNumber: false, allowNullableObject: true, allowNullableBoolean: false, allowNullableString: false, allowNullableNumber: false, allowNullableEnum: false, allowAny: false }` |
| TS-TYPE-26 | A default uses `??`, never `\|\|` | `count \|\| 10` replaces a real 0 | `eslint:@typescript-eslint/prefer-nullish-coalescing` | default options |
| TS-TYPE-27 | No condition the types prove constant | A dead branch hides a wrong type or a removed case | `eslint:@typescript-eslint/no-unnecessary-condition` | preset |
| TS-TYPE-28 | Object shapes are `type`, never `interface` | One way. `interface` merges declarations silently | `eslint:@typescript-eslint/consistent-type-definitions` | `['error', 'type']` |
| TS-TYPE-29 | A method in a type is written as a property (`run: () => void`) | Method syntax is checked bivariantly, property syntax strictly | `eslint:@typescript-eslint/method-signature-style` | `['error', 'property']` |
| TS-TYPE-30 | Members of a `type` literal, parameters and return types are `readonly` (`readonly x`, `readonly T[]`, `ReadonlyMap`). Locals inside a body are exempt | Readonly by default (ADR-0007). A callee cannot mutate what it was handed | `custom-lint:readonly-signatures` | message: "Mark it readonly. Fix: `readonly` on the member, `readonly T[]` for arrays. A field that must change belongs to a state-owner class" |
| TS-TYPE-31 | Arrays are written `T[]` and `readonly T[]` | One way to spell an array | `eslint:@typescript-eslint/array-type` | `{ default: 'array', readonly: 'array' }` |
| TS-TYPE-32 | A private class field never reassigned is `readonly` | Shows which state a state owner really changes | `eslint:@typescript-eslint/prefer-readonly` | default options |
| TS-TYPE-33 | `@ts-expect-error` only with a reason of 10+ characters. Never `@ts-ignore` or `@ts-nocheck` | A suppression without a reason outlives its cause | `eslint:@typescript-eslint/ban-ts-comment` | preset (`minimumDescriptionLength: 10`) |
| TS-TYPE-34 | Ids and keys compare ordinally. `localeCompare` only in Vue display code | Locale order differs between machines and breaks keys and dedupe | `eslint:no-restricted-properties` | `{ property: 'localeCompare' }`, off for `**/*.vue` |
| TS-TYPE-35 | A non-string array sorts with a comparator | `[10, 9].sort()` is `[10, 9]` | `eslint:@typescript-eslint/require-array-sort-compare` | `{ ignoreStringArrays: true }` |
| TS-TYPE-36 | Equality is `===` | `==` coerces | `eslint:eqeqeq` | `['error', 'always']` |
| TS-TYPE-37 | No implicit coercion (`!!x`, `+x`, `'' + x`) | Write the conversion: `Number(x)`, `String(x)`, `x !== undefined` | `eslint:no-implicit-coercion` | default options |
| TS-TYPE-38 | `parseInt` takes a radix | The old system emulated JS parsing in C#. Here it is one explicit call | `eslint:radix` | default options |

## Shape (TS-SHAPE)

| ID | Rule | Why | Enforcer | Setting |
|---|---|---|---|---|
| TS-SHAPE-1 | Named exports only. Config files (`*.config.ts`, `eslint.config.js`) and `.vue` are exempt | One name per thing across the repo, grep and knip find it | `eslint:no-restricted-exports` | `{ restrictDefaultExports: { direct: true, named: true, defaultFrom: true, namedFrom: true, namespaceFrom: true } }` |
| TS-SHAPE-2 | No `export *` | It hides the public surface | `eslint:no-restricted-syntax` | `ExportAllDeclaration` |
| TS-SHAPE-3 | A name is exported at its declaration. An export list (`export { a }`, with or without `from`) exists only in an `index.ts` | No re-export chains (ADR-0007), import-then-export included | `eslint:no-restricted-syntax` | `ExportNamedDeclaration:not([declaration])`, off for `**/index.ts` |
| TS-SHAPE-4 | A file holds at most 400 lines of code | An agent reads a file whole in one pass | `eslint:max-lines` | `{ max: 400, skipBlankLines: true, skipComments: true }` |
| TS-SHAPE-5 | A function holds at most 60 lines of code. Test files are exempt | One function, one screen | `eslint:max-lines-per-function` | `{ max: 60, skipBlankLines: true, skipComments: true }` |
| TS-SHAPE-6 | Cognitive complexity at most 15 per function | Past that, a change to one branch breaks another | `eslint:sonarjs/cognitive-complexity` | `['error', 15]` |
| TS-SHAPE-7 | At most 3 positional parameters, then one options object | Named fields read at the call site | `eslint:@typescript-eslint/max-params` | `{ max: 3 }` |
| TS-SHAPE-8 | No positional `boolean` parameter, in a function, a method, a function type or a defaulted parameter (setters exempt). Use a string-literal union or an options field: ADR-0003's `runNow(force)` is spelled `runNow({ force })` | `fetch(q, true)` hides its meaning. The .NET rule "an enum, not two bools", stricter | `eslint:no-restricted-syntax` | the boolean selectors in `tooling.md` (replaces `sonarjs/no-selector-parameter`) |
| TS-SHAPE-9 | An `if`/`else if` chain of 4+ branches (a final `else` counts) becomes a `switch` over a union or a handler table | Adding a case = adding a row (own-tools rule) | `eslint:no-restricted-syntax` | the two if-chain selectors in `tooling.md` |
| TS-SHAPE-10 | A file opens with one `//` line: what it does. `.vue` exempt | An agent knows the file before it reads it | `eslint:sonarjs/file-header` | `{ headerFormat: '^\\/\\/ \\S', isRegularExpression: true }` |
| TS-SHAPE-11 | Values `camelCase`, types `PascalCase`, a `const` may be `UPPER_CASE`, destructured names are free | One spelling per kind, snake_case row fields stay readable | `eslint:@typescript-eslint/naming-convention` | the selector list in `tooling.md` |
| TS-SHAPE-12 | File and folder names are `kebab-case` (`.vue` components `PascalCase`) | One spelling, no case collision on Windows | `test:file-names-kebab-case` | walks `apps/` and `packages/` |
| TS-SHAPE-13 | No module-level `let` and no module-level `new X()` | A long-lived daemon keeps module state between calls. State lives in a class made by `createX(deps)` | `eslint:no-restricted-syntax` | `moduleState` selectors in `tooling.md` |
| TS-SHAPE-14 | A module-level object or array literal is a readonly table (`as const`) | A bare `{}` or `[]` at module level is mutable shared state | `eslint:no-restricted-syntax` | `moduleState` object and array selectors |
| TS-SHAPE-15 | No work at module load: no top-level call statement or `await`, no call in a module-level initializer. Schema building (`z.*`) and `defineModule(...)` are exempt, entry and test files too | Order at load is hidden and runs once per runtime | `eslint:no-restricted-syntax` | `moduleLoad` selectors in `tooling.md` |
| TS-SHAPE-16 | No class of static members only | A class is a state owner (ADR-0007). Free functions otherwise | `eslint:@typescript-eslint/no-extraneous-class` | preset |
| TS-SHAPE-17 | Inheritance at most one level (`extends Error` counts as one) | Composition over inheritance. Unions replace hierarchies | `test:max-inheritance-depth` | `packages/config/fitness/max-inheritance-depth.test.ts`, type-aware: the TypeScript checker reads each class's base chain (across imports, generic bases and mixins); a library or built-in base (`Error`, `TypeError`, a node stream) counts as one level and its own chain is not followed in every `.ts`, `.mts`, `.js` and `.mjs` file of the repo but planted fixtures and generated output; `.vue` files are not read (none holds a class). Message: "Inheritance deeper than one level. Fix: compose, or model the variants as a union" |
| TS-SHAPE-18 | No `TODO`, `FIXME`, `XXX` or `HACK` comment. Open work is an issue | A marker in code is a task nobody tracks | `eslint:no-warning-comments` | `{ terms: ['todo', 'fixme', 'xxx', 'hack'], location: 'start' }` (sonar `todo-tag`, `fixme-tag` off) |
| TS-SHAPE-19 | No commented-out code | git keeps history | `eslint:sonarjs/no-commented-code` | on (not in sonar's preset, added) |
| TS-SHAPE-20 | `const` unless reassigned | Shows what changes | `eslint:prefer-const` | default options |
| TS-SHAPE-21 | No reassignment of a parameter and no write to its properties. Exception: the walk's `state` (tooling.md, per-file relaxations) | The caller's value stays the caller's | `eslint:no-param-reassign` | `{ props: true }` |
| TS-SHAPE-22 | No `console`. The logger comes from `ctx` or deps. Scripts exempt | Structured JSON logs only (ADR-0003) | `eslint:no-console` | `error`, off for `scripts/**` |
| TS-SHAPE-23 | Braces on every block | No dangling statement after an edit | `eslint:curly` | `['error', 'all']`, placed after eslint-config-prettier |
| TS-SHAPE-24 | No duplicated block over 50 tokens across the repo | Agents copy the nearest example. Duplication is caught before it spreads | `test:duplication-scan` | jscpd, `minTokens: 50` (`.jscpd.json`). `scripts/duplication-scan.mjs` reads the total clone count from jscpd's JSON report and holds it to `MAX_CLONES`, a ceiling that only goes down: over it fails, under it passes and asks to lower it, an unreadable report did not run. The gate's `duplication-scan` leg and the root script `pnpm test:duplication-scan` |

## Errors (TS-ERR)

| ID | Rule | Why | Enforcer | Setting |
|---|---|---|---|---|
| TS-ERR-1 | One `Result<T, E>` type, in `packages/contracts`. No local `Result` alias | One way to say "expected refusal" (ADR-0003) | `eslint:no-restricted-syntax` | `TSTypeAliasDeclaration[id.name='Result']`, off for `packages/contracts/src/result.ts` |
| TS-ERR-2 | Only `Error` objects are thrown | A thrown string has no stack and no `cause` | `eslint:@typescript-eslint/only-throw-error` | preset |
| TS-ERR-3 | A rejection carries an `Error` | Same, for promises | `eslint:@typescript-eslint/prefer-promise-reject-errors` | preset |
| TS-ERR-4 | A caught value is `unknown` until narrowed | Anything can be thrown | `tsc:useUnknownInCatchVariables` | on through `strict` |
| TS-ERR-5 | A rethrow inside `catch` passes `{ cause }` | The first failure stays in the log | `eslint:preserve-caught-error` | `{ requireCatchParameter: true }` |
| TS-ERR-6 | No empty or comment-only `catch` | A swallowed error is a fail-open path | `eslint:sonarjs/no-ignored-exceptions` | preset |
| TS-ERR-7 | Untrusted input is parsed with `safeParse` into a `Result`. `.parse` (which throws) is for trusted data and tests | A bad GGG answer is an expected refusal, not a crash | `custom-lint:zod-safe-parse-at-boundary` | type-aware (receiver is a `ZodType`), applies to files that read HTTP, files, GGG answers, settings, IPC and worker messages, message: "Fix: `Schema.safeParse(x)` and map the error into the Result" |
| TS-ERR-9 | A `catch` block or `.catch()` handler never returns a constant (`0`, `null`, `''`, `[]`, `{}`) | The mechanical half of TS-ERR-8 (`review.md`): a constant from a catch is a fail-open default | `eslint:no-restricted-syntax` | `CatchClause > BlockStatement > ReturnStatement > :matches(Literal, ArrayExpression, ObjectExpression).argument` and the `.catch(() => ...)` arrow selector |

## Async and time (TS-ASYNC)

| ID | Rule | Why | Enforcer | Setting |
|---|---|---|---|---|
| TS-ASYNC-1 | No floating promise, and `void promise` is no escape. A promise is awaited, returned, or handed to `detach(promise, onError)` from `packages/contracts` | An unawaited rejection kills the process or vanishes. One named way to run in the background | `eslint:@typescript-eslint/no-floating-promises` | `{ ignoreVoid: false }` |
| TS-ASYNC-2 | No promise where a `void` callback or a condition is expected | `if (promise)` is always true | `eslint:@typescript-eslint/no-misused-promises` | preset |
| TS-ASYNC-3 | `await` only a thenable | Awaiting a value is a type mistake | `eslint:@typescript-eslint/await-thenable` | preset |
| TS-ASYNC-4 | A function that returns a promise is `async` | A sync `throw` inside it becomes a rejection, one error path | `eslint:@typescript-eslint/promise-function-async` | default options |
| TS-ASYNC-5 | Inside `try`, a promise is returned with `return await` | Otherwise the `catch` misses the rejection | `eslint:@typescript-eslint/return-await` | preset (`error-handling-correctness-only`) |
| TS-ASYNC-6 | A call into the trade http helper, a store query or a job body passes an `AbortSignal`: their types make `signal` required | Every external call has a timeout (.NET architecture rule). A new I/O helper is `review.md` | `tsc:strict` | `signal: AbortSignal` is a required member of those three types, `strictNullChecks` refuses `undefined` |
| TS-ASYNC-7 | No global `fetch` | One schema, one signal, one rate-limit owner (S3 R24) | `eslint:no-restricted-globals` | `fetch`, off for `packages/trade/src/http/**`, `apps/overlay/src/main/daemon-client/**`, `apps/overlay/src/poe2-panel/poe2-adapter.ts`, `apps/daemon/hub/src/shell/api.ts`, `apps/daemon/hub/src/shell/bus.ts` and `packages/config/testing/loopback.ts` |
| TS-ASYNC-8 | No `globalThis.fetch` | Same path around TS-ASYNC-7 | `eslint:no-restricted-properties` | `globalThis.fetch`, off for `packages/trade/src/http/**` |
| TS-ASYNC-9 | No network module: `http`, `https`, `http2`, `net`, `tls`, `dgram` (with or without `node:`) and `undici` | A second network path to GGG paces against its own picture of the limits (S3 R24) | `eslint:no-restricted-imports` | pattern `^(node:)?(http\|https\|http2\|net\|tls\|dgram)$\|^undici$`, off for `packages/trade/src/http/**` |
| TS-ASYNC-10 | No string or template literal names `pathofexile.com` | Only the own-transport file knows the GGG host (S3 R24) | `eslint:no-restricted-syntax` | `Literal[value=/pathofexile\.com/]`, `TemplateElement[value.raw=/pathofexile\.com/]`, off for `packages/trade/src/http/**` and vendored overlay code |
| TS-ASYNC-11 | No raw timer global (`setTimeout`, `setInterval`, `setImmediate`). Waits use `clock.sleep(ms, signal)`, loops are jobs | A hand-written loop is a second job runner (ADR-0003), raw timers ignore the fake clock | `eslint:no-restricted-globals` | 3 names, off for `apps/*/src/adapters/clock.ts` |
| TS-ASYNC-12 | No raw timer through `globalThis` | Same path around TS-ASYNC-11 | `eslint:no-restricted-properties` | `globalThis.setTimeout`, `.setInterval`, `.setImmediate`, off in the clock adapter |
| TS-ASYNC-13 | No `timers` or `timers/promises` import | Same, the module form | `eslint:no-restricted-imports` | pattern `^(node:)?timers(/promises)?$`, off in the clock adapter |
| TS-ASYNC-14 | Time comes from the injected clock: no `Date.now()`, `performance.now()`, `process.hrtime` | Tests run on a fake clock (ADR-0008) | `eslint:no-restricted-properties` | 3 entries, off in the clock adapter |
| TS-ASYNC-15 | No `new Date()` without an argument and no `Date()` call | Both read the wall clock | `eslint:no-restricted-syntax` | `NewExpression[callee.name='Date'][arguments.length=0]`, `CallExpression[callee.name='Date']` |
| TS-ASYNC-16 | Randomness comes from the injected `rng` | Jitter and first-wake are reproducible in tests | `eslint:no-restricted-properties` | `Math.random`, off in the clock adapter (`sonarjs/pseudo-random` off) |
| TS-ASYNC-17 | The clock's `sleep` and the job scheduler take `MonotonicMs`. Passing a `WallMs` does not compile. Monotonic time for every other interval is `review.md` | A wall-clock step breaks pacing (failure class "wall clock for intervals") | `tsc:strict` | branded `MonotonicMs` and `WallMs` in contracts |
| TS-ASYNC-18 | A child process is started only by the child-process job | The job holds the Job Object, the timeout and the progress protocol (ADR-0003) | `eslint:no-restricted-imports` | pattern `^(node:)?child_process$`, off for the job runner file |

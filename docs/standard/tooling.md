# Tooling: what `packages/config` holds

Every checkable rule lives in `packages/config` (ADR-0007). The configs below were run in
a scratch project against the pinned versions: every rule id resolved, every option passed its schema,
every restricted selector fired on a planted violation (README, "Verification").

## Versions (exact, `pnpm` catalog)

| Package | Version | Role |
|---|---|---|
| `typescript` | 7.0.2 | `tsc`: typecheck and build gate |
| `@typescript/typescript6` | 6.0.2 | the TS API for typescript-eslint, vue-tsc and the type-reading fitness tests, aliased as `typescript` inside `packages/config` with a literal version, `"typescript": "npm:@typescript/typescript6@6.0.2"` (`@catalog:` inside an `npm:` alias is refused by pnpm, SP3) |
| `@typescript/old` | 6.0.3 | pinned exact by the pnpm override `"@typescript/old": "npm:typescript@6.0.3"` (an alias, not a registry name: `"6.0.3"` alone fails `ERR_PNPM_FETCH_404`, SP3): `@typescript/typescript6` asks for `typescript@^6`, which resolved 6.0.3. pnpm is required: npm loads TS 7 into typescript-eslint and vue-tsc (the skeleton spike) |
| `eslint`, `@eslint/js` | 10.13.0, 10.0.1 | linter, core rules |
| `typescript-eslint` | 8.72.0 | parser, `strict-type-checked` (not semver-stable, so exact) |
| `eslint-plugin-sonarjs` | 4.2.2 | complexity and bug patterns |
| `@vitest/eslint-plugin` | 1.6.28 | test rules |
| `@eslint-community/eslint-plugin-eslint-comments` | 4.8.1 | disable-comment rules |
| `eslint-plugin-vue`, `vue-eslint-parser` | 10.11.1, 10.4.1 | Vue rules |
| `vue-tsc` | 3.3.13 | template typecheck: the gate's `vue-tsc` leg runs it on each tsconfig whose `extends` names `tsconfig/vue.json`, and the `tsc` leg skips those (D25) |
| `eslint-config-prettier` | 10.1.8 | turns off rules Prettier owns |
| `prettier` | 3.9.10 | format |
| `dependency-cruiser` | 18.7.0 | boundaries |
| `knip` | 6.43.0 | unused files, exports, dependencies |
| `jscpd` | 5.4.2 | duplication scan (scheduled) |
| `kysely-codegen` | 0.20.0 | row types, `--verify` leg. Its peer range says `better-sqlite3 <13.0.0`: the workspace sets `peerDependencyRules.allowedVersions` `{ "kysely-codegen>better-sqlite3": "13.1.1" }`, and `typescript` is a direct dependency of the package that runs it (it loads TS at run time, SP1) |

## Layout

```
packages/config/
  tsconfig/base.json  tsconfig/package.json  tsconfig/app.json  tsconfig/vue.json
  eslint/index.js        the flat config below
  eslint/selectors.js    the restricted-syntax lists, composed per file group
  eslint/rules/<name>.js the custom rules, each with a RuleTester test beside it
  depcruise.cjs          dependency-cruiser rules
  knip.json  prettier.json
  testing/               vitest setup (network guard), readFixture()
  fitness/<name>.test.ts the architecture fitness tests
```

Root files only point here: `eslint.config.js` re-exports `@exile-workbench/config/eslint`,
`package.json` has `"prettier": "@exile-workbench/config/prettier"`, the gate passes
`--config packages/config/depcruise.cjs` and `--config packages/config/knip.json`. Every project's
`tsconfig.json` extends one of the four bases by that path.

## tsconfig bases

`tsconfig/base.json` (every base extends it):

```json
{
  "compilerOptions": {
    "target": "es2024", "lib": ["es2024"], "module": "nodenext", "moduleResolution": "nodenext",
    "strict": true, "noUncheckedIndexedAccess": true, "exactOptionalPropertyTypes": true,
    "verbatimModuleSyntax": true, "noImplicitOverride": true, "noFallthroughCasesInSwitch": true,
    "noImplicitReturns": true, "noPropertyAccessFromIndexSignature": true,
    "noUncheckedSideEffectImports": true, "erasableSyntaxOnly": true,
    "forceConsistentCasingInFileNames": true, "skipLibCheck": true, "types": ["node"]
  }
}
```

`tsconfig/package.json` adds `"isolatedDeclarations": true, "declaration": true`. `tsconfig/app.json`
adds nothing yet. `tsconfig/vue.json` adds `"lib": ["es2024", "dom"]`, `"jsx": "preserve"` and
`"vueCompilerOptions": { "strictTemplates": true }`. TS 7.0.2 `tsc.exe` and TS 6 both accepted every
flag (a planted unknown flag failed with TS5023 in both).

## ESLint flat config (`eslint/index.js`)

Presets, in order: `@eslint/js` `recommended`, typescript-eslint `strictTypeChecked`, sonarjs
`recommended`, vue `flat/recommended-error`, then the blocks below, then `eslint-config-prettier`, then
one last block `{ rules: { curly: ['error', 'all'] } }`: eslint-config-prettier turns `curly` off, and
its README names only `multi-line` and `multi-or-nest` as conflicting with Prettier.
Resolved on a `.ts` file: 481 rules at `error`, 0 at `warn`.

```js
linterOptions: { reportUnusedDisableDirectives: 'error', reportUnusedInlineConfigs: 'error' },
languageOptions: { parserOptions: { projectService: true, tsconfigRootDir, extraFileExtensions: ['.vue'] } },
// .vue files: parserOptions.parser = tseslint.parser under vue-eslint-parser
rules: {
  // typescript-eslint beyond the preset
  '@typescript-eslint/no-floating-promises': ['error', { ignoreVoid: false }],
  '@typescript-eslint/switch-exhaustiveness-check': ['error', { considerDefaultExhaustiveForUnions: false, requireDefaultForNonUnion: true, allowDefaultCaseForExhaustiveSwitch: false }],
  '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
  '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
  '@typescript-eslint/strict-boolean-expressions': ['error', { allowString: false, allowNumber: false, allowNullableObject: true, allowNullableBoolean: false, allowNullableString: false, allowNullableNumber: false, allowNullableEnum: false, allowAny: false }],
  '@typescript-eslint/prefer-nullish-coalescing': 'error',
  '@typescript-eslint/promise-function-async': 'error',
  '@typescript-eslint/require-array-sort-compare': ['error', { ignoreStringArrays: true }],
  '@typescript-eslint/method-signature-style': ['error', 'property'],
  '@typescript-eslint/no-import-type-side-effects': 'error',
  '@typescript-eslint/array-type': ['error', { default: 'array', readonly: 'array' }],
  '@typescript-eslint/prefer-readonly': 'error',
  '@typescript-eslint/max-params': ['error', { max: 3 }],
  '@typescript-eslint/naming-convention': ['error',
    { selector: 'default', format: ['camelCase'], leadingUnderscore: 'allow' },
    { selector: 'variable', modifiers: ['const'], format: ['camelCase', 'UPPER_CASE', 'PascalCase'] },
    { selector: 'variable', modifiers: ['destructured'], format: null },   // snake_case row fields
    { selector: 'typeLike', format: ['PascalCase'] },
    { selector: 'objectLiteralProperty', format: null },
    { selector: 'import', format: null }],
  // core
  eqeqeq: ['error', 'always'], radix: 'error', 'no-console': 'error',   // curly: after prettier
  'no-param-reassign': ['error', { props: true }], 'prefer-const': 'error', 'no-implicit-coercion': 'error',
  'preserve-caught-error': ['error', { requireCatchParameter: true }],
  'no-warning-comments': ['error', { terms: ['todo', 'fixme', 'xxx', 'hack'], location: 'start' }],
  'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
  'max-lines-per-function': ['error', { max: 60, skipBlankLines: true, skipComments: true }],
  'no-restricted-exports': ['error', { restrictDefaultExports: { direct: true, named: true, defaultFrom: true, namedFrom: true, namespaceFrom: true } }],
  'no-restricted-syntax': selectors.forFile(...),                  // the lists below
  'no-restricted-properties': ['error', ...restrictedProperties],   // Date.now, performance.now, process.hrtime,
      // globalThis.setTimeout/setInterval/setImmediate/fetch, Math.random, JSON.parse, process.env,
      // process.exit, sql.raw, vi.mock, vi.doMock, *.localeCompare
  'no-restricted-globals': ['error', ...restrictedGlobals],         // setTimeout, setInterval, setImmediate, fetch
  'no-restricted-imports': ['error', { patterns: [                  // each with a "why. Fix: how" message
    { regex: '^(node:)?fs(/promises)?$' }, { regex: '^(node:)?timers(/promises)?$' },
    { regex: '^(node:)?child_process$' }, { regex: '^(node:)?(http|https|http2|net|tls|dgram)$|^undici$' },
    { regex: '^(node:)?sqlite$' }] }],
  // sonarjs
  'sonarjs/cognitive-complexity': ['error', 15],
  'sonarjs/file-header': ['error', { headerFormat: '^\\/\\/ \\S', isRegularExpression: true }],
  'sonarjs/no-commented-code': 'error',
  'sonarjs/todo-tag': 'off', 'sonarjs/fixme-tag': 'off',          // no-warning-comments owns these
  'sonarjs/no-selector-parameter': 'off',                         // TS-SHAPE-8 is stricter
  'sonarjs/pseudo-random': 'off',                                 // TS-ASYNC-16
  'sonarjs/assertions-in-tests': 'off',                           // TS-TEST-7
  'sonarjs/no-exclusive-tests': 'off', 'sonarjs/no-skipped-tests': 'off',   // vitest plugin owns these
  'sonarjs/no-unused-vars': 'off', 'sonarjs/unused-import': 'off', 'sonarjs/deprecation': 'off', // typescript-eslint owns these
  // vue
  'vue/block-lang': ['error', { script: { lang: 'ts' } }],
  'vue/component-api-style': ['error', ['script-setup']],
  'vue/define-props-declaration': ['error', 'type-based'],
  'vue/define-emits-declaration': ['error', 'type-based'],
  'vue/require-typed-ref': 'error',
  // disable comments
  '@eslint-community/eslint-comments/require-description': ['error', { ignore: [] }],
  '@eslint-community/eslint-comments/no-unlimited-disable': 'error',
  // custom (packages/config/eslint/rules)
  'ew/readonly-signatures': 'error', 'ew/zod-safe-parse-at-boundary': 'error', 'ew/max-inheritance-depth': 'error',
}
// **/*.test.ts block: plugin @vitest/eslint-plugin as `vitest`
//   'vitest/no-focused-tests': 'error', 'vitest/no-disabled-tests': 'error',
//   'vitest/no-restricted-matchers': ['error', { 'not.toThrow': '<why. Fix>', 'not.toThrowError': '<why. Fix>' }]
```

Every message of a restricted entry is written as `"<why>. Fix: <how>."` (TS-TOOL-7).

### Restricted-syntax lists (`eslint/selectors.js`)

`no-restricted-syntax` takes one array per file, so the lists are composed per file group.
`TOP` = `:matches(Program > VariableDeclaration, Program > ExportNamedDeclaration > VariableDeclaration) > VariableDeclarator`.
`BOOL` = `[typeAnnotation.typeAnnotation.type='TSBooleanKeyword']`.

| List | Selectors |
|---|---|
| `importExport` | `ImportExpression[source.type!='Literal']`, `ExportAllDeclaration` |
| `reExport` | `ExportNamedDeclaration:not([declaration])` |
| `moduleState` | `:matches(Program, Program > ExportNamedDeclaration) > VariableDeclaration[kind='let']`, `TOP[init.type='NewExpression']`, `TOP[init.type=/^(ObjectExpression\|ArrayExpression)$/]`, `TOP > TSSatisfiesExpression.init[expression.type=/^(ObjectExpression\|ArrayExpression)$/]` |
| `moduleLoad` | `Program > ExpressionStatement[expression.type=/^(CallExpression\|AwaitExpression)$/]`, `TOP[init.type=/^(CallExpression\|AwaitExpression)$/]:not([init.callee.name=/^(defineModule\|Symbol)$/]):not(:has(MemberExpression > Identifier.object[name=/^(z\|Object)$/]))` |
| `shape` | if-chains: `IfStatement > IfStatement.alternate > IfStatement.alternate > IfStatement.alternate` and `IfStatement > IfStatement.alternate > IfStatement.alternate > BlockStatement.alternate`. Booleans: `MethodDefinition[kind!='set'] > FunctionExpression > Identifier.params BOOL`, the same under `FunctionDeclaration`, `ArrowFunctionExpression`, `FunctionExpression` and `:matches(TSFunctionType, TSMethodSignature, TSDeclareFunction, TSCallSignatureDeclaration)`, and `AssignmentPattern[right.type='Literal'][right.raw=/^(true\|false)$/]`. `TSTypeAliasDeclaration[id.name='Result']`. Wall clock: `NewExpression[callee.name='Date'][arguments.length=0]`, `CallExpression[callee.name='Date']`. GGG host: `Literal[value=/pathofexile\.com/]`, `TemplateElement[value.raw=/pathofexile\.com/]`. Catch defaults: `CatchClause > BlockStatement > ReturnStatement > :matches(Literal, ArrayExpression, ObjectExpression).argument`, `CallExpression[callee.property.name='catch'] > ArrowFunctionExpression > :matches(Literal, ArrayExpression, ObjectExpression).body`. Brands: `TSTypePredicate[typeAnnotation.typeAnnotation.typeName.name=/^(LeagueId\|QueryId\|ListingId\|CurrencyId\|ItemHash\|Chaos\|Divine)$/]`, `CallExpression[callee.property.name='brand']` |

| File group | Lists |
|---|---|
| default | importExport, reExport, moduleState, moduleLoad, shape |
| `**/index.ts` | importExport, moduleState, moduleLoad, shape |
| `**/*.test.ts` | importExport, reExport, moduleState, shape |
| entry files (`apps/*/src/main.ts`, `scripts/**`) | importExport, reExport, moduleState, shape |

### Per-file relaxations (each with its reason in the config)

| Files | Off | Reason |
|---|---|---|
| `**/*.test.ts` | `max-lines-per-function` | a `describe` block is long by nature |
| `**/*.test.ts` | `sonarjs/no-floating-point-equality` | specs pin doubles bit-exact (`toBe` = `Object.is`) |
| `packages/pricing/src/walk/**/*.ts` | `no-param-reassign` property writes through `state` (`ignorePropertyModificationsFor: ['state']`) | S4's `RunState` is the run's one mutable record |
| `apps/daemon/src/modules/**` | `sonarjs/cognitive-complexity` set to 5 | TS-MOD-17 |
| `**/*.config.{ts,js}`, `**/*.vue` | `no-restricted-exports` | the tool needs a default export |
| `apps/browser-ext/src/entrypoints/**/*.ts` | `no-restricted-exports` | WXT reads each entry point's default export (S32 R1) |
| `apps/browser-ext/test/**` | the `fs` and network patterns; in `*.test.ts` the GGG host selector | the e2e harness owns its temp profiles and serves the mapped GGG host from loopback (S32 R19) |
| `apps/browser-ext/src/worker/{family.ts,family.test.ts,tap.ts}` | the GGG host selector | the tap matches the trade answers the page already got by the GGG host, it never sends to it (S32 R11) |
| `apps/browser-ext/src/entrypoints/trade.content.ts` | the GGG host selector | the content script's match patterns name the trade pages it runs on, it never sends to the host (S32 R15) |
| `apps/browser-ext/src/entrypoints/popup/main.ts`, `apps/browser-ext/src/entrypoints/background.ts` | `globalThis.fetch`, `Date.now`, the `moduleLoad` list | the extension's composition roots: they start at load and hand the fetch and the clock to the units they wire (S32 R16, Task 13); every other extension file is refused them |
| `apps/browser-ext/src/entrypoints/background.ts` | `no-console` except `console.debug` | the worker's dropped-event and refusal lines go to its own console at debug level (S32 R12, AC13) |
| `apps/browser-ext/test/probe/stub-ext/*.js` | `no-restricted-syntax`, with `chrome` as a global | the probe's plain MV3 stub registers its listeners at load (S32 Task 3) |
| `**/*.vue` | `sonarjs/file-header`, the `localeCompare` entry | VUE exemptions |
| `apps/*/src/adapters/clock.ts` | timer globals and `globalThis` timers, `Date.now`, `performance.now`, `process.hrtime`, `Math.random`, the `timers` pattern | the one clock and rng adapter |
| `apps/*/src/adapters/fs.ts`, `packages/config/testing/fixtures.ts`, `browser-profiles.ts` | the `fs` pattern | the fs adapter, the fixture helper and the e2e drivers' temp profile sweep |
| `packages/trade/src/http/**` | `fetch`, `globalThis.fetch`, the network pattern, the GGG host selector | the own-transport file (S3 R24) |
| vendored overlay code (S6 names the paths) | the GGG host selector | upstream as-is (ADR-0005) |
| `packages/contracts/src/**` | the `.brand()` selector | the one home of brands |
| `packages/contracts/src/result.ts`, `json.ts` | the `Result` selector, `JSON.parse` | their one home |
| `apps/daemon/src/settings/**` | `process.env` | the settings loader |
| the child-process job runner | the `child_process` pattern | the one runner |
| `scripts/**` | `no-console`, `process.exit` | CLI output |
| `scripts/pack-installer.mjs`, `scripts/pack/**` | the fs, child process and net import bans | S38: the installer's pack copies and reads built files, runs the builds, cargo and vpk, and smokes the packed daemon on loopback |
| `scripts/parts/**` | the `fs` pattern | a part's repository is laid out in a temp folder, and its tests plant small repositories |
| `packages/config/testing/children.test.ts` | the `fs` pattern | it writes the nested suite's temp files |
| `packages/config/testing/children.ts` | the `child_process` pattern | the one test-side child runner |
| `packages/config/testing/network-guard.ts` | the network pattern | the guard patches `net` itself |
| `packages/config/testing/network-guard.ts`, `children.ts`, `unit-layer-guard.ts`, `shared-worker-guard.ts` | the moduleLoad selectors | vitest setup files: registration at load is their job |
| `eslint.config.js`, `packages/config/eslint/**`, `packages/config/depcruise.cjs` | `no-restricted-syntax`, `no-restricted-exports` | tool config files: data tables the tool loads once, and the tool needs a default export |
| `**/*.js` | typed rules (`tseslint.configs.disableTypeChecked`) | config files have no type info |

Ignored: `**/dist/**`, `**/generated/**`, `node_modules/**`, vendored upstream trees (ADR-0005).

## dependency-cruiser (`depcruise.cjs`)

All rules `severity: 'error'`, each `comment` states the fix. Options: `doNotFollow` `node_modules` and a
package's own `^(apps|packages)/[^/]+/dist/` (an import into it is still judged, its imports are not
followed), `exclude` `^packages/config/fitness/fixtures/` (the planted trees), `tsPreCompilationDeps: true`, `tsConfig`, `enhancedResolveOptions` with `exportsFields: ['exports']` and
`conditionNames: ['import', 'require', 'node', 'default', 'types']` (an exports map with only conditional entries resolves only when they are named).
`M` = `^apps/daemon/src/modules/`. Every path is anchored, so `node_modules/...` never matches a
module rule.

| Rule | from | to |
|---|---|---|
| `no-circular` | any | `circular: true` |
| `module-only-through-index` | `M([^/]+)/` | `M[^/]+/`, pathNot `M$1/` and `M[^/]+/index\.ts$` |
| `outside-only-through-index` | pathNot `M` | `M[^/]+/`, pathNot `M[^/]+/index\.ts$` |
| `module-imports-module-types-only` | `M([^/]+)/` | `M[^/]+/index\.ts$`, pathNot `M$1/`, `dependencyTypesNot: ['type-only']` |
| `packages-not-apps` | `^packages/` | `^apps/` |
| `no-app-to-app` | `^apps/([^/]+)/` | `^apps/`, pathNot `^apps/$1/` |
| `no-relative-cross-package` | `^((apps\|packages)/[^/]+)/` | `^(apps\|packages)/`, pathNot `^$1/`, `dependencyTypes: ['local']` |
| `contracts-is-a-leaf` | `^packages/contracts/`, pathNot `\.test\.ts$` and `^packages/contracts/fixtures/` (tests and fixtures may use the shared testing helpers) | `^packages/`, pathNot `^packages/contracts/` |
| `domain-packages-not-store` | `^packages/(trade\|pricing\|game-data\|vision)/` | `^packages/store/` |
| `sql-only-in-store` | pathNot `^packages/store/` | `(^\|/)node_modules/(kysely\|better-sqlite3)/\|^(node:)?sqlite$` |
| `auto-switch-starts-no-process` | `^apps/overlay/src/(main/game-choice/auto-switch\|adapters/open-windows)\.ts$` | `^(node:)?child_process$`, `reachable: true` (S24 R22) |
| `pricing-imports-contracts-and-config-only` | `^packages/pricing/` | `^packages/`, pathNot `^packages/(pricing\|contracts\|config)/` |
| `own-transport-only-through-barrel` | pathNot `^packages/trade/src/index\.ts$` and `^packages/trade/src/http/` | `^packages/trade/src/http/(own\|ninja)\.ts$` |
| `browser-ext-imports-contracts-and-wxt-only` | `^apps/browser-ext/src/`, pathNot `\.test\.ts$` | pathNot `^apps/browser-ext/src/`, `^packages/contracts/`, `(^\|/)node_modules/(wxt\|@wxt-dev/[^/]+)/`, `^@exile-workbench/contracts$` |
| `browser-ext-no-node-builtin` | `^apps/browser-ext/src/`, pathNot `\.test\.ts$` | `dependencyTypes: ['core']` |
| `pg-only-in-export-pg` | pathNot `^tools/export-pg/src/pg/` | `(^\|/)node_modules/(pg\|pg-[a-z-]+\|pgpass)/\|^pg$` |
| `duckdb-only-in-store-duckdb` | pathNot `^packages/store/src/duckdb/` | `(^\|/)node_modules/@duckdb/\|^@duckdb/node-api$` |
| `grading-store-only-in-grading-worker` | pathNot `^apps/daemon/src/modules/grading/worker/` and `^packages/store/src/(duckdb\|parquet)/` | `^packages/store/src/(duckdb\|parquet)/\|^@exile-workbench/store/duckdb$` |
| `grading-no-network` | `^(apps/daemon/src/modules/grading/\|packages/store/src/(duckdb\|parquet)/\|packages/pricing/src/grading/)` | `^@exile-workbench/trade$\|^packages/trade/\|^(node:)?(net\|http\|https)$\|(^\|/)node_modules/undici/` |
| `store-kysely-in-query-folders` | `^packages/store/src/`, pathNot `^packages/store/src/(meta\|pricing\|trade\|ninja\|jobs\|shop-watch\|market-watch\|sales-watch\|scanner\|stash\|agent\|builds\|generated)/` and `^packages/store/src/codegen-schema\.ts$` | `(^\|/)node_modules/kysely/` |
| `store-folder-own-module` (two rules) | `^packages/store/src/market-watch/`; `^apps/daemon/src/modules/market-watch/` | `^packages/store/src/(meta\|pricing\|trade\|ninja\|jobs\|shop-watch)/`; `^packages/store/src/`, pathNot `^packages/store/src/index\.ts$` |
| `store-row-types-stay-in-store` | pathNot `^packages/store/` | `^packages/store/src/generated/` |
| `no-dist-import` | `^(apps\|packages)/` | `/dist/`, pathNot `(^\|/)node_modules/` |
| `not-to-test` | pathNot `\.test\.ts$` | `\.test\.ts$` |
| `testing-helpers-not-in-production` | pathNot the test side (`\.test\.ts$`, `/test/`, `/testing/`, `\.(testing\|testkit)\.ts$`, `-fakes\.ts$`, `/fixtures/`, `/bench/`, the overlay's `build/fake-vendor.ts`, `packages/config/eslint/`, `scripts/`, `vitest.config.ts`) | `^packages/config/testing/` |
| `one-library-per-job` | any | `(^\|/)node_modules/(axios\|got\|node-fetch\|yup\|joi\|valibot\|superstruct\|io-ts\|ajv\|winston\|bunyan\|moment\|lodash\|inversify\|tsyringe\|awilix\|neverthrow\|effect)/` |
| `not-to-unresolvable` | any | `couldNotResolve: true` |

depcruise exits with the violation count (10 in the probe), so the gate maps any non-zero exit to 1
and a crash or a missing config to 2.

## knip (`knip.json`)

```json
{
  "workspaces": {
    ".": { "entry": ["scripts/*.mjs"], "project": ["scripts/**/*.{mjs,ts}"] },
    "apps/*": { "entry": ["src/main.ts", "scripts/*.ts"], "project": ["src/**/*.{ts,vue}", "scripts/**/*.ts"] },
    "packages/config": {
      "entry": ["depcruise.cjs", "testing/{index,network-guard,children,unit-layer-guard,shared-worker-guard}.ts"],
      "project": ["**/*.{ts,js,cjs}", "!fitness/fixtures/**"]
    },
    "packages/store": {
      "entry": ["src/index.ts", "testing/fixtures/typecheck/*.mts"],
      "project": ["src/**/*.ts"]
    },
    "packages/*": { "entry": ["src/index.ts"], "project": ["src/**/*.ts"] }
  },
  "includeEntryExports": true,
  "ignoreExportsUsedInFile": false,
  "ignoreDependencies": ["fast-check", "kysely", "kysely-codegen"],
  "ignoreIssues": { "<path>": ["exports" | "types"] },
  "rules": { "files": "error", "dependencies": "error", "devDependencies": "error", "unlisted": "error",
             "unresolved": "error", "exports": "error", "types": "error", "duplicates": "error", "binaries": "error" }
}
```

`ignoreDependencies` are tools run by name and never imported. `ignoreIssues` (in the file, one line per path) are public
surfaces for a consumer outside the workspace: `apps/daemon/src/http/guards.ts`, `packages/config/depcruise.cjs`,
`packages/config/testing/index.ts`, `packages/contracts/src/index.ts`, the store's `index.ts` and two generated files, and the
store typecheck fixtures. A new ignore needs its reason in the commit.

## Prettier (`prettier.json`)

`{ "printWidth": 100, "singleQuote": true, "trailingComma": "all", "semi": true, "endOfLine": "lf" }`.
Prettier only warns on an unknown option and exits 0, so an unknown option passes `prettier --check`. TS-TOOL-4's
`test:configs-extend-base` names every key of `prettier.json` that is not an option of Prettier's `getSupportInfo()`
(`$schema` and `overrides` pass).

## Tooling rules (TS-TOOL)

| ID | Rule | Why | Enforcer | Setting |
|---|---|---|---|---|
| TS-TOOL-1 | One command, `pnpm gate`, answers pass (0), fail (1) or did not run (2) | One command gives pass/fail (ADR-0007). A crash is never green | `test:gate-exit-codes` | enforced under other names: `scripts/gate.test.ts` "a crashed leg is exit 2, a lint error exit 1, a clean tree exit 0" (the gate's own test with a planted lint error, a planted crash and a clean tree) |
| TS-TOOL-2 | Every tool rule runs at `error`. No `warn` anywhere | A warning is ignored. The .NET `TreatWarningsAsErrors` | `test:standard-matches-config` | `calculateConfigForFile` on one file per group, no severity 1 |
| TS-TOOL-3 | Every `eslint:` and `tsc:` rule of `docs/standard` is on in the resolved config with the stated option | The document and the config cannot drift | `test:standard-matches-config` | parses the Enforcer column of these files |
| TS-TOOL-4 | Every tsconfig extends a base from `packages/config/tsconfig/`, no other ESLint or Prettier config exists, and the Prettier config has no unknown option | One home for every checkable rule (ADR-0007) | `test:configs-extend-base` | `packages/config/fitness/configs-extend-base.test.ts`: every `tsconfig.json` the gate's `findTsconfigs` walks reaches a base through its top-level `extends` chain (a string or an array, read as TypeScript reads it with `ts.readConfigFile`, comments included). `packages/config/fitness/config-homes.ts`: a walk of the repo (dependencies, `vendor/`, `private/`, build and generated output and planted `fixtures/` left out) names every `eslint.config.*` or `.eslintrc*` but the root `eslint.config.js`, every `.prettierrc*` or `prettier.config.*`, a package.json holding `eslintConfig` or a nested `prettier` key, and a root `prettier` key other than `@exile-workbench/config/prettier`; and every unknown option of `prettier.json` |
| TS-TOOL-5 | An `eslint-disable` comment carries `-- <reason>` | A suppression without a reason outlives its cause | `eslint:@eslint-community/eslint-comments/require-description` | `{ ignore: [] }` |
| TS-TOOL-6 | No unused `eslint-disable` and no unused inline config | A stale suppression hides the next real finding | `eslint:linterOptions.reportUnusedDisableDirectives` | `'error'`, with `reportUnusedInlineConfigs: 'error'` |
| TS-TOOL-7 | Every custom rule and restricted entry message states the fix (`Fix: ...`) | Agents act on the message (ADR-0007) | `test:custom-rule-messages` | RuleTester suites plus `packages/config/fitness/custom-rule-messages.test.ts`: every block of the flat config array (so each file group's override counts) is read, and every `no-restricted-syntax`, `-imports` (paths and patterns), `-properties` and `-globals` entry at a severity above off, and every message of our own `local` plugin's rules, ends in `. Fix: <how>.`; an entry with no message fails. `no-restricted-exports` takes no message |
| TS-TOOL-8 | Every file is Prettier-formatted | Formatting is generated, never discussed | `codegen-check` | `prettier --check` on changed files in the loop, all files in the full run |
| TS-TOOL-9 | Every dependency is an exact version, and a version used by two packages comes from the pnpm catalog | `strict-type-checked` and transitive tools are not semver-stable. One version per tool | `test:deps-pinned` | enforced under other names: `packages/config/fitness/version-pins.test.ts` "has exact pins, shared versions in the catalog, and Node and pnpm pinned, every package read" and "a range, a tag, a name two packages share outside the catalog and an inexact override are each named"; it reads every `package.json`, `pnpm-workspace.yaml` and the overrides |
| TS-TOOL-10 | Node and pnpm are pinned (`engines`, `packageManager`) | The daemon runs on a pinned Node (ADR-0003) | `test:toolchain-pinned` | enforced under other names: `packages/config/fitness/version-pins.test.ts` "a root with engines.node 24 and a pnpm packageManager passes" and "a root with neither field names both", and the repo case above: root `package.json` `engines.node` names Node 24 and `packageManager` pins `pnpm@<x.y.z>`. Today's values: `>=24 <25` and `pnpm@12.10.1` (the pnpm that wrote `pnpm-lock.yaml`) |
| TS-TOOL-11 | A dependency's licence is on the allowlist (MIT, Apache-2.0, BSD-2/3, ISC, 0BSD) or listed with its reason | The repo is MIT and goes public | `test:dependency-licences` | sonarjs is a proposed dev-only exception (Open question 3). `@resvg/resvg-js` (and its `@resvg/resvg-js-win32-x64-msvc` binary) is MPL-2.0, a dev-only, build-time exception: `apps/overlay/build/brand-icons.mjs` rasterises the brand SVG with it, no shipped code links it, and MPL is file-level copyleft that leaves our files MIT |
| TS-TOOL-12 | Dependency advisories are scanned | The .NET `NuGetAuditMode=all` | `test:dependency-audit` | `pnpm audit --json` read by `scripts/dependency-audit.mjs`: a high or critical advisory fails it, no report (registry unreachable) or an unknown severity did not run. Root script `pnpm test:dependency-audit`, run by hand, no scheduled runner yet. |
| TS-TOOL-13 | No unused file | Dead code drifts and misleads agents | `knip` | `rules.files` |
| TS-TOOL-14 | No unused export or exported type | A public surface only where a consumer exists | `knip` | `rules.exports`, `rules.types`, `includeEntryExports` |
| TS-TOOL-15 | No unused and no unlisted dependency | The graph and the lockfile tell the truth | `knip` | `rules.dependencies`, `devDependencies`, `unlisted` |
| TS-TOOL-17 | The root `CLAUDE.md` stays at most 100 lines | Bloated instructions get ignored (ADR-0007) | `test:claude-md-size` | |

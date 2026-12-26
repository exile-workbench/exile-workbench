# Exile Workbench TypeScript standard

adrs: ADR-0001, ADR-0002, ADR-0003, ADR-0005, ADR-0007, ADR-0008

The code standard of this repo (ADR-0007). It carries the principles of a
strict .NET standard and the failure classes reviews found, expressed in TypeScript and checked by tools. Prose covers design only.

## Files

| File | Area | IDs |
|---|---|---|
| `language.md` | types, brands, readonly, code shape, errors, async and time | TS-TYPE, TS-SHAPE, TS-ERR, TS-ASYNC |
| `modules.md` | packages vs modules, boundaries, registry, context, events, routes, files | TS-MOD |
| `data.md` | zod at boundaries, SQL in the store, migrations, secrets | TS-DATA |
| `tests.md` | test conventions and their checks | TS-TEST |
| `vue.md` | what the Hub and overlay mounts need | TS-VUE |
| `tooling.md` | the exact `packages/config` contents, versions, tool rules | TS-TOOL |
| `review.md` | every review-only rule, listed once | TS-REV and the review-only area ids |

## Rule format

`TS-<AREA>-<n>`: one rule, one line. Why: one line. Enforcer: exactly one of

| Enforcer | Meaning |
|---|---|
| `tsc:<flag>` | a compiler option in the tsconfig bases (TS 7 `tsc`, `vue-tsc` on TS 6 for templates) |
| `eslint:<rule id>` | a rule of ESLint core, typescript-eslint, eslint-plugin-sonarjs, eslint-plugin-vue, @vitest/eslint-plugin or @eslint-community/eslint-plugin-eslint-comments. One entry, `eslint:linterOptions.reportUnusedDisableDirectives`, is a linter option, not a rule |
| `depcruise:<rule name>` | a forbidden rule in `packages/config/depcruise.cjs` |
| `knip` | a knip issue type at `error` |
| `custom-lint:<name>` | a proposed ESLint rule in `packages/config/eslint/rules/`. Its message states the fix |
| `test:<name>` | a fitness test in `packages/config/fitness/` (or the vitest setting it names), or the root script of that name with its own tested wrapper under `scripts/` (`test:dependency-audit`, `test:duplication-scan`). Fails red, never skips |
| `codegen-check` | the committed file equals what its generator writes (`prettier --check`, kysely-codegen `--verify`) |
| `review` | no tool can check it. Listed once, in `review.md`, with why |

A rule a tool learns to check moves from `review.md` to its area file. A rule turned off for a file
group is listed in `tooling.md` with its reason.

## How the enforcers run

| Point | When | Runs | Scope |
|---|---|---|---|
| Editor | while typing | ESLint language server, TS 7 language service | the open file |
| Edit hook | after each edit by an agent | ESLint (typed) and `prettier --check` on the file, dependency-cruiser on the file | the edited file |
| Turn-end hook | when an agent's turn ends | `tsc` on the changed packages, `vue-tsc` when a `.vue` changed, dependency-cruiser on the changed files | changed packages |
| While you work (`pnpm t`) | after a change | the changed tests, those beside the changed files, those that import them and the light ones that judge the whole tree, none that starts a real program; ESLint, Prettier, `tsc`, knip and dependency-cruiser (ADR-0008) | changed files; knip, dependency-cruiser and the judges: repo |
| Static checks (`pnpm gate --static --before-install`) | once a branch, before it is merged | `tsc`, `vue-tsc`, ESLint, Prettier, dependency-cruiser, knip and the duplication scan, no test and no build. Its last line is `static: PASS` or `static: FAIL` and never stands for the gate's verdict | repo |
| Gate (`pnpm gate --before-install`) | once, before a deploy | `tsc`, `vue-tsc`, ESLint, Prettier, dependency-cruiser, the codegen leg (TS-DATA-8), the affected vitest files (ADR-0008), every fitness test and the duplication scan (`duplication-scan` leg, TS-SHAPE-24: the repo's clone count against a ceiling that only goes down) | affected set (the duplication scan: repo) |
| Landing check (`node scripts/landing-check.mjs --base <main's tip> --before-install`) | once, before a branch is installed | the static checks over the whole tree, and the tests the change can reach (ADR-0008) | repo, affected tests |
| Full run (`pnpm vitest run` and the gate) | before a release | every leg of the gate and the whole suite over a clean checkout of main | repo |
| Scheduled scan | while the game is closed | knip, dependency-cruiser in full, `pnpm audit`, the licence check, Stryker on the bank. No scheduled runner yet: `pnpm audit` runs by hand as `pnpm test:dependency-audit` | repo |
| Review | every change | `review.md` and the ADRs the change's spec cites | the diff |

The hooks show a violation at once, so an agent never builds on it (ADR-0003). Red at the gate never
commits or deploys. Exit codes everywhere: 0 pass, 1 fail, 2 did not run. A tool whose own exit code
means something else (dependency-cruiser exits with its violation count, kysely-codegen throws on a
stale file) is mapped by the gate on exact output tokens.

A fitness test whose subject does not exist yet (`api-contract-additive` before the first route,
`migrations-expand-contract` before the first release) arrives with its subject, in the same change.

## Counts

210 rules. Per enforcer:

| Enforcer | Rules | Distinct checks |
|---|---|---|
| `eslint` | 88 | 58 rule ids and 1 linter option |
| `test` | 42 | 40 fitness tests |
| `review` | 38 | 13 area rules and 25 TS-REV rules, all in `review.md` |
| `tsc` | 17 | 14 flags (`strict` also carries three type-level rules) |
| `depcruise` | 17 | 16 forbidden rules |
| `custom-lint` | 3 | 3 proposed rules |
| `knip` | 3 | 1 tool |
| `codegen-check` | 2 | Prettier, the kysely-codegen leg |

Per file: `language.md` 88, `review.md` 38, `modules.md` 31, `tooling.md` 16, `tests.md` 16,
`data.md` 14, `vue.md` 7.

## Verification

The source of truth for "does this id exist in this version" is the pinned package itself, fetched
from the npm registry and read as text.

- **Every `eslint:` rule id (58)**: present in its pinned package, not deprecated, and at `error` in the
  resolved config of a scratch project with the config of `tooling.md` (`calculateConfigForFile` on a
  `.ts`, a `.test.ts` and a `.vue` file). 481 rules at `error`, 0 at `warn`. The first run caught
  eslint-config-prettier turning `curly` off, fixed here.
- **Every option** passed ESLint's rule schema validation (an invalid option fails config load).
- **Every restricted selector and import pattern** reported on a planted violation: computed import,
  `export *`, export list, import-then-export, module `let`, `new`, `{}`, `[]` and call initializer,
  top-level call, boolean parameter in a function, a function type and a default, 4-branch if-chains
  with and without a final `else`, local `Result`, a brand predicate, a second `.brand()`, `new Date()`,
  `Date()`, `process.hrtime`, `globalThis.setTimeout`, `globalThis.fetch`, the GGG host literal, a
  catch returning `[]`, `void promise`, `fs/promises`, `node:timers/promises`, bare `child_process`,
  `node:https`, `node:sqlite`, `.not.toThrowError()`, `it.only`, `it.skip`, a disable with no reason.
  Not reported, as intended: `z.object(...)` chains and `defineModule(...)` at module level, an
  `as const` table, a boolean field in an options object, a re-export in `index.ts`, a top-level `it()`.
- **Every `tsc:` flag**: accepted by TS 7.0.2 `tsc.exe` and by TS 6. A planted unknown flag failed with
  TS5023 in both.
- **dependency-cruiser**: the config passed `--validate` and reported planted violations of
  `no-circular`, `module-only-through-index`, `outside-only-through-index`,
  `module-imports-module-types-only`, `no-relative-cross-package`, `domain-packages-not-store`,
  `sql-only-in-store` (`node:sqlite` from two places) and `store-row-types-stay-in-store`. Not
  reported, as intended: `main.ts` importing `zod` and a module's `index.ts`, an `import type` of
  another module's index. A store `index.ts` re-exporting a generated row type was not reported by
  dependency-cruiser, which is why TS-DATA-6 is a type-reading test.
- **knip**: the config was accepted and reported planted unused files, exports and dependencies.
- **Prettier**: the options print no "Ignored unknown option" (a planted unknown option did).
- **kysely-codegen 0.20.0**: `--verify`, `--dialect`, `--url`, `--out-file` are in `dist/cli/flags.js`.
  The stale case throws "Generated types are not up-to-date!" and the clean case logs "Generated types
  are up-to-date!" (`dist/generator/generator/generate.js:39,43`).

**Not verified** (named per item):

- The 3 `custom-lint` rules are proposals. They exist once `packages/config` builds them.
- The fitness tests are built, in `packages/config/fitness/`. Whether each of the 40 specified ones is among them was not counted.
- dependency-cruiser rules with no planted violation: `packages-not-apps`, `no-app-to-app`,
  `contracts-is-a-leaf`, `store-queries-in-tables`, `no-dist-import`, `not-to-test`,
  `one-library-per-job`, `not-to-unresolvable`. Their syntax passed `--validate`.
- knip's `workspaces` block (the scratch project had none).
- `vue/component-api-style` is on, but did not report an Options-API sample with only `props`.
- `tsc:strictTemplates`: the option exists in `@vue/language-core` 3.3.13 (`types.d.ts:10`). vue-tsc
  was not run.
- vitest `expect.requireAssertions`: the option exists in vitest 5.0.5's CLI definitions. Not run.
- The kysely-codegen leg was not run against a database.

## .NET rules not carried

| .NET rule | Why not here |
|---|---|
| One type per file, file named after the type | TS colocates a type with its functions. TS-SHAPE-4/5 cap size instead |
| Namespace = folder, file-scoped namespaces | ESM paths are the namespace |
| `internal` vs `public` visibility | Package `exports` and module `index.ts` are the visibility (TS-MOD-6, 13, 14) |
| Seal types with no subtypes | No TS equivalent. Inheritance is capped at one level (TS-SHAPE-17) |
| `_camelCase` private fields, `Async` suffix | Types show a promise. TS-ASYNC-1 catches a dropped one |
| Pattern name suffixes, read the refactoring mirror | The mirror is private. The pattern is named in the header line (TS-REV-12) |
| No Service Locator, DI lifetimes, scope validation | No DI container (ADR-0003, TS-MOD-8) |
| `LangVersion` by target, records vs structs | One pinned TS. Values are readonly object types |
| `StringComparison` and `IFormatProvider` everywhere | Carried as ordinal ids (TS-TYPE-34). `Intl` formatting lives in Vue display code only |
| Stable sort via LINQ | JS `sort` is stable since ES2019. The comparator rule (TS-TYPE-35) is the real risk |
| `ArgumentException` families | `Result` for refusals, `Error` with `cause` for bugs (TS-ERR) |
| `lock` never across `await`, `HttpClient` factory | Single-threaded JS. One http helper and one bank own concurrency |
| `[LoggerMessage]`, XML docs on public members | Structured logs from the Fastify logger. Explicit types (TS-TYPE-11) carry the contract, prose docs rot |
| Resilience pipeline order, circuit breaker, outbox, inbox, saga | The bank owns pacing and GGG retries (ADR-0004, S2, S3). Idempotent retries are TS-REV-15. One process: written-first-emitted-second (TS-REV-4) replaces an outbox |
| Stateless services, cache rules | The daemon is the state owner by design. No cache exists yet (YAGNI) |
| OpenTelemetry, metrics, traces, liveness vs readiness | One user: logs plus `/status` (ADR-0003) |
| Authentication policy, HTTPS only, developer exception page | Loopback daemon (ADR-0009). Error bodies carry no stack (TS-MOD-24) |
| 3NF, surrogate keys, sequential GUIDs, collation-aware guards | Schema design belongs to S5. TS-DATA-9..12 hold what tools can check |
| Money as `decimal` or integer minor units | PoE amounts are fractional exchange ratios with no minor unit. Amounts are S1's branded `Chaos` and `Divine` numbers, other currencies `Money` (TS-REV-8) |
| Soft delete, tenant keys | One user, no tenants. No soft delete exists |
| `dotnet ef` flags, pending-model check, migration bundles | SQL migrations and the codegen leg (TS-DATA-8, 11, 12) |
| Connection pooling, approved writes on shared databases | One writer connection (ADR-0002). Harness rules, not code rules |
| xUnit, NSubstitute, `Method_Scenario_Expected` | vitest, fakes by deps, given / when / then (`tests.md`) |
| `TreatWarningsAsErrors` and analyzer levels | Carried: everything at `error` (TS-TOOL-2) |
| Central package management, lock file | Carried as the pnpm catalog and exact pins (TS-TOOL-9) |
| SemVer, Source Link, package validation, `InternalsVisibleTo` | Internal packages are not published |
| `ConfigureAwait`, CS1591, `.editorconfig` severities | No equivalent. Severities live in `packages/config` |

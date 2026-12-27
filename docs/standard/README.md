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
| `test:<name>` | a fitness test in `packages/config/fitness/` (or the vitest setting it names), or the root script of that name with its own tested wrapper under `scripts/` (`test:dependency-audit`, `test:duplication-scan`). Fails red, never skips |
| `codegen-check` | the committed file equals what its generator writes (`prettier --check`, kysely-codegen `--verify`) |
| `review` | no tool can check it. Listed once, in `review.md`, with why |

A rule a tool learns to check moves from `review.md` to its area file. A rule turned off for a file
group is listed in `tooling.md` with its reason.

## How the enforcers run

| Point | When | Runs | Scope |
|---|---|---|---|
| Editor | while typing | ESLint language server, TS 7 language service | the open file |
| While you work (`pnpm t`) | after a change | the changed tests, those beside the changed files, those that import them and the light ones that judge the whole tree, none that starts a real program; ESLint, Prettier, `tsc`, `vue-tsc`, knip and dependency-cruiser (ADR-0008) | changed files; types: their packages and every dependent; knip, dependency-cruiser and the judges: repo |
| Static checks (`pnpm gate --static --before-install`) | once a branch, before it is merged | `tsc`, `vue-tsc`, ESLint, Prettier, dependency-cruiser, knip and the duplication scan, no test and no build. Its last line is `static: PASS` or `static: FAIL` and never stands for the gate's verdict | repo |
| Gate (`pnpm gate --before-install`) | once, before a deploy | `tsc`, `vue-tsc`, ESLint, Prettier, dependency-cruiser, the codegen leg (TS-DATA-8), the affected vitest files (ADR-0008), every fitness test and the duplication scan (`duplication-scan` leg, TS-SHAPE-24: the repo's clone count against a ceiling that only goes down) | affected set (the duplication scan: repo) |
| Landing check (`node scripts/landing-check.mjs --base <main's tip> --before-install`) | once, before a branch is installed | the static checks over the whole tree, and the tests the change can reach (ADR-0008) | repo, affected tests |
| Full run (`pnpm vitest run` and the gate) | before a release | every leg of the gate and the whole suite over a clean checkout of main | repo |
| Review | every change | `review.md` and the ADRs | the diff |

Red at the gate never deploys. Exit codes everywhere: 0 pass, 1 fail, 2 did not run. A tool whose own exit code
means something else (dependency-cruiser exits with its violation count, kysely-codegen throws on a
stale file) is mapped by the gate on exact output tokens.

A fitness test whose subject does not exist yet (`api-contract-additive` before the first route,
`migrations-expand-contract` before the first release) arrives with its subject, in the same change.

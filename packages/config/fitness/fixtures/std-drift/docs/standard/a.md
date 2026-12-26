# Fixture standard

| ID | Rule | Why | Enforcer | Setting |
|---|---|---|---|---|
| TS-X-1 | Strict | Why | `tsc:strict` | `true` |
| TS-X-2 | Override | Why | `tsc:noImplicitOverride` | `true` |
| TS-X-3 | No var | Why | `eslint:no-var` | preset |
| TS-X-4 | Triple equals | Why | `eslint:eqeqeq` | `['error', 'always']` |
| TS-X-5 | No cycles | Why | `depcruise:no-circular` | any |
| TS-X-6 | No test imports | Why | `depcruise:not-to-test` | any |
| TS-X-7 | No unused files | Why | `knip` | `rules.files` |
| TS-X-8 | By eye | Why | `review` | none |

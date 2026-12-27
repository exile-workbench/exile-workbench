# Contributing

Thank you for looking. Bug reports and small fixes help most now. For anything larger, open an issue first, so that no work is lost.

## Set up

Follow "Build from source" in [`README.md`](README.md). The tests need three of its steps: the submodules,
`pnpm install --frozen-lockfile` and `node scripts/fetch-node.mjs`.

## Check your change

| Command                                           | What it does                                                                     |
| ------------------------------------------------- | -------------------------------------------------------------------------------- |
| `pnpm t`                                          | the tests and checks your change touches: run it while you work                  |
| `pnpm test:unit`                                  | every unit and page test, about 2 minutes; it needs those three steps            |
| `pnpm lint`                                       | ESLint over the whole tree, in parts, as many at once as the free memory holds   |
| `node scripts/gate.mjs --static --before-install` | types, lint, format, dead code, import rules and duplicates, over the whole tree |

`pnpm t` compares with `main`, so work on a branch; with nothing changed it answers DID NOT RUN and names the two commands below it.
It type-checks the packages that depend on a changed one too and names them.
It names the tests that start a real program (a browser, Electron, Path of Building) and leaves them out. Run one case of them with `pnpm t --real <file> -t "<case>"`.

The last command runs its tools side by side and wants about 14 GB of free memory. On a smaller PC run them one by one, as
[`ci.yml`](.github/workflows/ci.yml) does.

Every check ends in one of three ways: exit code 0 good, 1 bad, 2 did not run. A 2 is never a pass.

## Rules

- [`docs/standard/`](docs/standard/README.md) is the code standard, [`docs/adr/`](docs/adr/README.md) holds the decisions behind it.
- A change of behaviour comes with a test that fails without it.
- No real account name, character name, cookie or e-mail in a test, a fixture, a picture or an issue.
- Every request to the trade site goes through the rate-limit "bank" in `packages/trade`. A change that sends around it is not taken.
- Nothing reads the game's memory and nothing plays for the user: what happens in the game starts with a key the player pressed.
- Awakened PoE Trade and Exiled Exchange 2 are submodules. Never edit `vendor/`: our changes to them are the files in `patches/`.
- Exiled Exchange 2 asks its contributors not to use AI agents. Send that project nothing an agent wrote.

## The repositories of single tools

The browser extension and the Path of Building MCP server have repositories of their own, written from this one: `node scripts/parts/publish.mjs`
publishes them, [`parts/README.md`](parts/README.md) says how. Issues are welcome there. A pull request there is not merged: its change is made
here, with its author kept, and the pull request is closed with a link to the commit. The paths are the same, so a patch applies to both.

By sending a change you agree that it is published under the licence in [`LICENSE`](LICENSE).

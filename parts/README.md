# Parts with a repository of their own

Two tools of Exile Workbench and the page of the organization are shown in repositories of their own. Their source stays here, and `scripts/parts/publish.mjs`
publishes each one way: nobody commits in those repositories.

| Part                        | Its repository                                                                                            | State               |
| --------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------- |
| `exile-workbench-extension` | [exile-workbench/exile-workbench-extension](https://github.com/exile-workbench/exile-workbench-extension) | ready               |
| `org-profile`               | [exile-workbench/.github](https://github.com/exile-workbench/.github)                                     | ready, a page alone |
| `path-of-building-mcp`      | [exile-workbench/path-of-building-mcp](https://github.com/exile-workbench/path-of-building-mcp)           | ready               |

A part is two things here:

- `parts/<name>.json`, what it takes from this tree at one commit:
  - `repository`: the address it is published to.
  - `build`: `false` for a part of pages alone. Nothing is installed, built or tested then.
  - `take`: folders and files, at the same paths there.
  - `leave`: what of them stays here, a path or a glob, each with its reason.
  - `vendorFiles`: single files out of a submodule, for a part that needs no submodule. Name the licence file too.
  - `submodules`: whole ones, kept as submodules at the commit pinned here.
- `parts/<name>/`, the root files of its repository: `package.json` with `build` and `test`, `pnpm-workspace.yaml`, the lockfile,
  README, `THIRD_PARTY.md`, `.gitignore`, CI. They are laid over the rest last, so a file here wins over one that was taken.

## Publish

    node scripts/parts/publish.mjs <name> --from origin/main --subject "<line>" --push

It lays the part out in a temp folder, runs there what the part's own `ci.yml` runs with pnpm (install, types, lint, build, tests), then makes
one commit and sends it to the `repository` of the list, never to another address. The body of the commit names the source commit, which
the next run reads back, and the subjects since the last one.

GitHub shows the subject beside every file: 72 characters at most, the first one "<Name> <version>: the first public version", a later one
names the change. A version in it is the one of the part's `package.json`, which is this tree's and which the extension's manifest and
the server's `--version` show.

`--push` asks the public repositories with no sign-in: the source commit must be on `main` of Exile Workbench, and each submodule commit must
be fetchable from its address. It refuses a repository with a commit it did not make, and a state that does not follow the published one.

`--to <folder>` in place of `--push` is for a look at the result. The folder takes the commit; from a source that is not public it is marked
"Rehearsal", is not to be pushed, and nothing is published on top of it. A bare repository on this disk gets nothing. A folder that holds
anything else is refused.

Exit code 0 good, 1 refused or red, 2 did not run.

### Replacing what a repository holds, by hand

`--push` only ever adds a commit. When the published history itself has to go, say because it came from a source that was never public, and
only while that repository is private, do this in a clean clone of the public Exile Workbench with its submodules filled:

    node scripts/parts/publish.mjs <name> --from origin/main --subject "<line>" --to <empty folder>
    git -C <empty folder> push --force <repository of the list> main:main
    node scripts/parts/publish.mjs <name> --from origin/main --subject "<line>" --push

Stop after the first command if it says "rehearsed": the source is not public. The last one is the check: it must answer "nothing new" with
exit code 0, which says that the repository holds what the publisher makes and that the next `--push` will go on from there. Then start the
part's CI by hand; a private repository does not run it on a push.

## After a version moved

`packages/config/fitness/parts.test.ts` names each version of a part that is not this tree's. Write it into the file it names, then
`node scripts/parts/relock.mjs <name>` writes the lockfile of the part from this tree's.

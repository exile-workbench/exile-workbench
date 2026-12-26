# Plugin test fixtures

Public test fixtures of the plugin loader (the plugin contract with the bank's transports). They hold no private name: ids `a-1`, `a-2`, accounts `x#1`, `y#2`.

- `fixture-plugin/index.mjs` takes its case from the `fixture.json` beside it and needs nothing else.
- `hanging-plugin/index.mjs` never finishes its top-level `await`.

A test copies the folder it needs into its own temp data folder's `plugins\` with a manifest. Neither entry is imported anywhere else.

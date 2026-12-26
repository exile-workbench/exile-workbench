# PoE1 rung-0 corpus (S23 Task 8)

`rung0.json` merges two files of the old pricer (read-only reference `old-pricer`, last commit touching them
`033bbf57`, 05.10.2026), read 29.11.2026:

| Source | sha256 |
|---|---|
| `old: contract-fixtures/rung0.json` (327 cases) | `782ada8918286d2e443a4632cccc156ddb8a233432a1eec4bf80f03911279a46` |
| `old: contract-fixtures/rung0-edges.json` (78 cases) | `a65926f7abf21c4444929ad606003a753803d9055ef788850a395068b881bd60` |

What changed in the copy: each case's `parsed` member (the old parse projection, not read by AC6) is stripped; the
edge cases' names gain the prefix `edges/`; the two files' `options` are kept as `options` and `edgesOptions`. The
merged file's sha256 is `6070dcf1f5e5e4bd1e7cd538a944d56752b45674f6a815782df00640a380be1e`.

`deviations.json` is written for this plan (D-S23X-26): one line per case and aspect that differs from the old rung 0,
its reason classified by what differs (named in brackets at the end of each reason).

`items/` holds the Ctrl+Alt+C copies of Task 6, with their own `items/PROVENANCE.md`.

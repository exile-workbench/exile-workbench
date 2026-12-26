# pob-corpus

Measures Path of Building itself and keeps the answers as files: what the pob module (M6) is compared with. The plan, the
builds and the tolerance: the corpus spec.

- `pnpm pob-corpus write [build id ...]`: loads each build in PoB's own LuaJIT (`vendor/pob1`, `vendor/pob2`), one
  process per build, and writes `expected/<id>.json`.
- `pnpm pob-corpus check [build id ...]`: measures again and compares. Exit 0 equal, 1 different, 2 did not run (also
  when the PoB commit is another than the file's).
- `node tools/pob-corpus/src/measure.ts make <recipe> <file>`: makes a PoE2 build again with `src/lua/<recipe>.lua`, for
  example `make two-sets tools/pob-corpus/builds/p2-made-two-sets.xml`.

A whole run takes a few minutes, so it is no test of the gate. Run it after a re-pin of `vendor/pob1` or `vendor/pob2`.
It runs only PoB's files, this folder and the Lua host of `packages/pob`, writes nothing under `vendor/` and sends no request. Windows only: it loads
`runtime/lua51.dll`.

In a file, `"inf"` is infinity and `null` a value PoB does not have. An output `Minion.<name>` is the minion's. A case
lists only what moved: `[before, after]`.

A plain build's file also holds `popups`, the rows PoB's own window shows over a number (`src/lua/popups.lua`): one modifier per
row as value, type, stat, source, source name, flags, tags. `still` holds the lines put on an empty ring to see which numbers stay.
Both are described in C3 of the plan.

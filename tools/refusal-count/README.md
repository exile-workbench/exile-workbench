# refusal-count

Counts the refused PoE2 price checks in a store and copies one into the refusal corpus (S19 R15).
It opens `<data-dir>\state-poe2.db` read-only through the store's `openReadOnly`, so it runs beside a
running daemon. It sends nothing.

## Commands

Run from the repo root.

```text
node tools/refusal-count/src/main.ts --data-dir <path>
```

Prints one line per (reason, kind), newest group first: `<count>  <reason>  [<Item Class> / <Rarity>]`.
It reads the 10000 newest refused rows. When it reads exactly that many, it adds
`limit reached: the 10000 newest refused rows were counted`.

```text
node tools/refusal-count/src/main.ts --data-dir <path> --add <rowId> [--corpus <dir>]
```

Writes the row's `item_text` byte for byte as `price-checks-<rowId>.txt` and appends its `SOURCE.md`
row (`price_checks`, the id, the time, the reason, the sha256). The corpus defaults to
`packages/game-data/test/fixtures/poe2/refusals`. An existing file is never overwritten. When the
write or the `SOURCE.md` append fails, the written file is removed again. An added row needs its own
`expected.json` member, written by hand: the coverage test fails on a corpus file with none.
`--add` copies only a row of kind `refused`: any other kind is refused with
`not-refused: price_checks row <rowId> is a <kind> check, not a refusal, nothing written`.

## Exit codes

| Code | Meaning                                                                                                                                                              |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | read (and, with `--add`, written)                                                                                                                                    |
| 1    | a bad argument, an unknown `--add` id, a check that is no refusal, an existing target file, no `SOURCE.md` in the corpus, or a reason a `SOURCE.md` cell cannot hold |
| 2    | the store did not open (the message names the path and the error code), a read failed, or a read answered a shape its schema refuses                                 |

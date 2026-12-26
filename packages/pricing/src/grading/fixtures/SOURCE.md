# Source of repeat-pages.json

- Two graded PoE2 checks of the live archive (`archive/poe2/trade2-search`, read 23.12.2026): 268 and 647, each its
  page and the first search of the same body 2 hours to 7 days later.
- `asks`: `[rank on the first page, chaos]` of the strangers the check priced. `later`: the later page in its
  own order, each ask by its rank on the first page, -1 for an ask that page did not hold. `listedAfter`: priced asks the later page lacks and a still later search lists again.
- Listing ids are left out: a rank names an ask. Recorded once, never edited.

# Source of old-checks.json

- From the old pricer `old-pricer`, commit `d128eed4936b952d198bd90f77af88a802dffbf1`.
- Rows: the `p2Row` builder and `P2_TEXT` of `scripts/audit-accuracy.test.mjs:392-412`, with the
  options its tests at `:427-490` pass, plus one row with `replayOf` set.
- Expectations: the old `parsePoe2Check` (`scripts/audit-accuracy.mjs:736-770`) run once over those
  rows, its members `id`, `ts`, `league`, `category`, `key`, `item`, `purpose`, `listingId`, `note`,
  `status`, `replay`, `low`, `rates` written out.
- Copied once, never edited. A change to the parser that moves an answer is a finding, not a fixture
  update.

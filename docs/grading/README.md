# Grading truth rules

The grading child (`apps/daemon/src/modules/grading/`) grades the price the PoE2 suggester shows under the
newest rule file named in `rules.lock.json`. A report names that file and its sha256.

**A rule file is never edited: a change is `truth-rule-v<n+1>.json` with its own lock line.** The
lock maps each file name to the lower-hex sha256 of its bytes, and
`apps/daemon/src/modules/grading/rules-lock.test.ts` fails on a changed byte, a rule file with no
lock line or a lock line for a missing file. The run refuses a hash mismatch with exit 2
`grading.rule-unlocked`.

## What v3 grades (PoE2)

Everything is v2's but the number a check is judged by:

- From rules version 3 it is the price shown as the main one (the answer's `price`), before it the band low, which was the price then.
- From that version the page of the vanish truth holds the asks the outlier filter rejected too: the price is picked among them.
- A note at an earlier check's price or at its band low is our answer copied back: both are shown.

## What v2 grades (PoE2)

The population, the conversion, the arms and every truth but the vanish one are v1's. New:

- Vanish: a graded check's archived search page is compared with the first search of the same body 2 hours to
  7 days later, on a market of any size. When that search
  holds its whole market, every ask counts. On a page cut off by the page limit an ask counts only when two dearer asks are
  still listed after every still-listed ask at or under its price: equal prices come back in any order, and one dearer ask
  may have been made cheap since. The score is the vanish rate of the asks at or
  under our band low minus that of the dearer asks, each page compared with itself. There is no truth price, so a headline
  that moves up gains nothing on its own.
- Chance: every grade prints its score beside the mean score of 1000 seeded shuffles of its labels, and is decided only
  when under 5 % of them score at least the real score. For the priced truths the score is the share within 2x and the label
  is which truth belongs to which check.
- What "decided" leaves open: it says that asks up to our price sell sooner than dearer ones, not that our price is the best
  one. On the first 27 pairs the same pairs are also decided at 0.5x, 1.25x and 1.5x our price. The scores of two
  arms do not rank them. One market searched many times counts as many pairs, and noise is then decided in up to 7.8 % of
  cases, not 5 %.
- The report's `graded` reads the pooled grades only: many categories are many chances for noise.
- Rules never mix: a pair names its rule, and two rules in one score are a bug.

PoE1 grades under its own `poe1/truth-rule-v1.json`.

## What v1 grades

- Population: a check of the league with `kind` `run` or `reprice`, `answer_v` 1, `status`
  `ok`, a band low above 0 and both rates above 0. Every other row of the league with `answer_v` not
  0 counts in `window.byStatus`, and the old pricer's imported rows (`answer_v` 0) count once as
  `window.exported` and are never graded.
- Vanish: per graded check, its vanished stranger listings on the same `modVector`, one pair
  whose truth is the median ask. Another vector counts `modVectorMismatch`.
- Ledger: per sale, the graded check of the newest market-watch run of its listing at or
  before the sale, one pair at the sale price. An imported sale counts `exported`.
- Note: per item hash, the latest graded run whose item text holds `Note: ~b/o` or
  `Note: ~price`, one pair at the note's ask. A note whose ask, through an earlier check's rates,
  equals that check's band.low (same item hash, earlier `ts`) is our answer copied back: counted
  `echo`, never a pair.
- Old pricer: its exported checks, one line per row id (the newest `exportedAt`). Old note:
  per item key the latest check with a note and a low. Harvest: per listing the latest non-replay
  harvest check against its listing's latest ask at most `harvestMaxAgeMs` (48 h, inclusive) before.
- Truth: only vanished asks, sales, notes and listing asks, never an answer of ours.
- Conversion: through the graded check's own rates, chaos as is, divine and exalted times
  their rate, anything else no pair.
- Grade: `lnErr = ln(low / truth)`. Under `bar` pairs a grade prints only its count. Else the
  median ratio, the shares within, under and over 2x, the five ln 2 buckets, per category largest
  first, and the `worst` pairs by |lnErr|.
- Arms: `rules-v<n>` per `price_checks.rules_v`, `rules-v-null`, and `old-pricer`, never pooled.

## Must-know rows

- Row 40: every pricing change is graded by this audit, one arm per rules version.
- Row 45: a sell-within-N-hours headline ships only with a locked rule file of its own here and a
  decided grade for its category.

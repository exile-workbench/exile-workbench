# Pre-registration: the PoE1 grading truth rule v1 (S30 R9, R10)

Committed before the code that reads it and written before `grading-poe1` is first enabled, so before any graded PoE1 run. A test holds the sha256 below against the rule file.

## Rule

- File: `docs/grading/poe1/truth-rule-v1.json`, its `text` is the rule word for word.
- sha256: `97cccc5d1c6a486e39a4533f6af3e10a3ad328b8e5fc0e0d7a9659632e2222ae` (the line of `docs/grading/poe1/rules.lock.json`).
- Values: `bar` 20, `worst` 40, `harvestMaxAgeMs` 172800000 (PoE2 v1's, D-S30P-1; no source of this rule reads the last one).
- Sources: `vanish`, `ledger`, `note`. No `old-note` and no `harvest`: the PoE1 history is M3d (A4).
- A rule file is never edited. A change is `truth-rule-v2.json` with its own lock line and its own pre-registration.

## Population

A `price_checks` row of `state-poe1.db` in the configured PoE1 league with `kind` `run` or `reprice`, `answer_v` 1, `status` `ok`, a band low above 0 and a divine rate above 0. It is PoE2's population with the exalted term alone dropped: a PoE1 run needs the divine rate only. Every other row counts in the window by status.

## Vanish: one weight for both tables (Q1)

- `market_vanishes`: a row pairs with its prior check on the same mod vector, PoE2's rule.
- `scan_vanishes`: a row whose listing no `market_vanishes` row holds pairs with the newest graded check before it whose stored answer holds the row's query id. The row holds no mod vector, so its query id is the match. A row with no such check counts `scanUnpaired`. A listing's rows of several queries are one: the row with a check is used, else the listing counts `scanUnpaired` once.
- A listing in both tables counts once, as its `market_vanishes` row.
- A `scan_vanishes` row is a stranger's only: the scanner never asks a listing of the trade section's `ownAccounts` (letter case aside), and a row whose listing `my_listings` holds is left out. With `ownAccounts` empty `my_listings` is the only guard, and it is empty while shop-watch is off: name `ownAccounts` before the scanner is switched on.
- v1 weighs both tables the same: one pair per check, its truth the median over both tables' asks. The counts `market` and `scan` give the rows used per table, so a v2 can split them on evidence.

## What v1 can read until the PoE1 listing input (D10, D-S30P-7)

`market-watch-poe1` has no listing input yet, so `state-poe1.db` holds no `market_vanishes` row and no `market_watch_runs` row:

- vanish rests on `scan_vanishes` alone (`market` 0);
- the ledger counts every sale `unmatched`, since a ledger pair needs a market-watch run of its listing;
- the seller note is the one other source.

From the port on, both join under this same v1. A reader sees the change by the counts per table. Chosen over a v1 of scan and note with a v2 at the port, which would keep each rule's population fixed at the price of a second pre-registration and split arms.

## Known limit

A check that walked several rungs holds the answering rung's query id only, so a scan of an earlier rung's query pairs with nothing and counts `scanUnpaired`.

## Outcome rule

A grade prints only from 20 pairs per arm and source (and per category). Below that the report prints its count only. An empty source still writes its report.

## Results

Empty until the first report.

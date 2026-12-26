# Review-only rules

What no tool checks. Each rule is listed here once. Area rules that are review-only keep their area
id. The reviewer reads every change against this list and the ADRs (ADR-0007 mechanism
7). A rule here that a tool learns to check moves to its area file.

## Area rules with no tool

| ID | Rule | Why no tool |
|---|---|---|
| TS-TYPE-30 | Members of a `type` literal, parameters and return types are `readonly` (`readonly x`, `readonly T[]`, `ReadonlyMap`). Locals inside a body are exempt. A field that must change belongs to a state-owner class | No rule of the pinned linters reports it, and none is written |
| TS-ERR-7 | Untrusted input is parsed with `safeParse` into a `Result`. `.parse` (which throws) is for trusted data and tests | Which input is untrusted is domain knowledge |
| TS-ERR-8 | Expected refusal = `Result`, bug = `throw`. No `catch` or fallback returns a silent default or a false `ok`: a partial, missing or did-not-run answer is its own variant. TS-ERR-9 catches the constant-return case | "Expected" is a design call. A computed default looks like any value |
| TS-DATA-2 | A wire type is `z.infer` of its one contracts schema, or the declared type that schema is annotated with. No hand-written twin | Two shapes with one meaning are semantic |
| TS-DATA-13 | The code checks every invariant before the write and has a test for it: the database states only types, `NOT NULL` and the primary key (TS-DATA-9 forbids `UNIQUE`, `CHECK` and foreign keys) | Which invariants exist is domain knowledge |
| TS-DATA-14 | A write is reported done only after its transaction returns. A change of several rows is one transaction | Transaction scope spans calls |
| TS-DATA-15 | A list query is bounded (`limit`). A hot list pages by key, never `offset` | A query's heat is measured, not visible in code |
| TS-DATA-17 | Safety state (a budget, a pause, a stop, a deferral, a window) is persisted before the action it guards and enforced from storage after a restart. A run that never read it never overwrites it | Which state guards an action is a design call |
| TS-DATA-20 | GGG answers are read tolerantly (`z.looseObject` or `z.object`, unknown keys kept or stripped as the contract says) | Which side of the boundary a schema serves is intent. Our own inputs are checked by TS-DATA-3 |
| TS-TEST-13 | A new assertion is seen red against the defect it names before it is kept. Stryker on the bank in the scheduled run is the backstop | A tool cannot tell which defect a test names |
| TS-TEST-14 | A parser and the price math carry fast-check property tests | Which functions are parsers or money math is intent |
| TS-TEST-15 | A module that holds safety state has a restart test: build it over a store, act, rebuild it over the same store, assert the state holds | Follows TS-DATA-17 |
| TS-TEST-16 | Every reply shape the GGG client branches on (ok, 429, 403, error body, partial, empty) has a recorded fixture and a test | The trade client lists the shapes. A missing branch has no syntax |
| TS-TEST-17 | A pacing or budget rule is tested as a numeric invariant on the fake clock over hours of simulated time | The bound is domain knowledge |
| TS-VUE-8 | A screen gets data only from the daemon client and re-reads it by HTTP on reconnect and on a bus gap | A reconnect path is behaviour, not syntax |

## Design (TS-REV)

| ID | Rule | Why no tool |
|---|---|---|
| TS-REV-1 | Deep modules: a small public surface over a lot of behaviour. A new export needs a consumer today | "Deep" weighs intent against size. knip only proves an export is used |
| TS-REV-2 | A feature exists for a real in-game scenario. An extension point is built at the second case, shared code is extracted at the third copy | Whether a need is real is product knowledge |
| TS-REV-3 | One way per task. A change that adds a second way removes the first in the same change | Two ways look like two different things to a parser |
| TS-REV-4 | A fact is written before it is emitted. A fact that must survive a crash is never only on the bus | Order across awaits and files is not visible to lint |
| TS-REV-5 | An event name is a past-tense fact (`listing.archived`). The closed `DomainEvent` union is checked by tsc (TS-MOD-18) | Tense is language |
| TS-REV-6 | A new I/O helper takes a required `AbortSignal`, like the three typed ones of TS-ASYNC-6 | tsc checks calls into a type, not the shape of a new type |
| TS-REV-7 | Every interval, window and timeout uses `MonotonicMs`. `WallMs` only for stored instants, clamped on read | TS-ASYNC-17 types the clock and scheduler. Arithmetic on numbers elsewhere is invisible |
| TS-REV-8 | An amount crosses a function boundary as `Chaos`, `Divine` or `Money`, never a bare `number` | `number` is legal everywhere |
| TS-REV-9 | A resource a scope opens (a handle, a worker, a child, an `AbortController`) has one owner and is closed on every path, `using` / `await using` where the type is disposable | Ownership crosses calls. No rule in the pinned plugins tracks it |
| TS-REV-10 | CPU-heavy JS runs in a worker or a child process, never on the daemon's event loop | Cost is measured, not visible in syntax |
| TS-REV-11 | A comment says why or names a non-obvious constraint. A deliberate corner cut is marked `// yagni:` with its ceiling and upgrade path | Whether a comment restates the code is semantic |
| TS-REV-12 | A pattern in use is named in the file's header line (TS-SHAPE-10), with one line on why that pattern and not its neighbour | The header's presence is linted. Its truth is not |
| TS-REV-13 | A big change goes by branch by abstraction and finishes the last step (the old path deleted) | Completeness of a migration is a plan question |
| TS-REV-14 | A behaviour that must stay identical names the tests that pin it, and those tests run before merge | The list of unchanged behaviours is in the brief, not the code |

## Reliability and failure classes (TS-REV, continued)

| ID | Rule | Why no tool |
|---|---|---|
| TS-REV-15 | A retried operation is idempotent: a natural key or a `UNIQUE` constraint decides "already done". A non-idempotent call is never retried. Retry policy for GGG is the bank's | Idempotency is a property of the effect |
| TS-REV-16 | Every queue and buffer has a maximum size and a stated full policy (drop oldest, refuse, block) | A bound and its policy are design. `p-queue` has no size cap of its own |
| TS-REV-17 | A guard is driven end to end with combined triggers: no other route (a later step, a first-hit branch, a second caller) reaches around it | Failure class "a guard reachable around". The route set is semantic |
| TS-REV-18 | Untrusted text never reaches a command line: a child job takes an argument array with no shell | Failure class "untrusted text reaching a command". TS-DATA-19 covers logs |
| TS-REV-19 | A new parameter is passed at every call site and its result is used: pager, re-arm and second callers included | Failure class "the value dropped in the wiring". An optional parameter left out compiles |
| TS-REV-20 | A debounce is longer than its input period plus the request time, and needs consecutive fresh readings | Failure class "a debounce shorter than its input period" |
| TS-REV-21 | An input older than the last run (a verdict, a cache entry, a file after a crash) is compared by time or signature and treated as broken, never as current | Failure class "a stale input read as current" |
| TS-REV-22 | A dedupe or tracking key includes the failure kind | Failure class "an identity key too coarse" |
| TS-REV-23 | A timeout, stale or takeover limit sits above the worst-case duration of what it waits for, kill and exit waits included | Failure class "a limit below the worst case" |
| TS-REV-24 | Scope comes from evidence: where an event really happens is read from code or data before the change is scoped | Failure class "scope from a guess" |
| TS-REV-25 | A fix round's own diff is checked against every failure class, not only the finding it closes | Failure class "the fix brings a new defect" |

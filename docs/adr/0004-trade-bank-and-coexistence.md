# ADR-0004: The trade bank owns the rate limits

Status: accepted.

## Context

GGG limits trade per account (search 3/5 s with the session cookie) and per IP (8/10 s ... 600/3 h).
Two processes that both send on one account or IP cannot honour the limits, because neither sees
the other's spend.

## Decision

- **The bank** (`packages/trade`) is the single owner of rate-limit state. Its
  semantics are types and tests:
  - **State per transport.** The program has one: one account on one connection. A plugin may add transports. One limiter per family: search, fetch,
    exchange, history, trade data, stash items, character (PoE1 and PoE2), poe.ninja, ninja builds, cdn.
  - **Windows** are learned from `X-Rate-Limit-Rules` / `X-Rate-Limit-<rule>` / `-State`. A cold
    start seeds 1 per 5 s, or GGG's measured rows for stash and character, until the first headers.
    Hosts with no headers (poe.ninja, cdn) get static windows. History is metered by account.
  - **Gates.** A 429 gates the family for max(`Retry-After`, the violated tier's timeout), clamped to
    6 h. A `-State` restriction on a 200 also gates. Consecutive 429s count as strikes, each logged
    as an incident. A 429 evicts queued background and agent requests.
  - **Outside spend.** Slots the server counts beyond our grants are burned locally, logged, and
    shrink capacity through a reserve capped at 30 %. A 500 ms pad absorbs clock skew. Outside
    clients report spend through `POST /bank/observe` and ask through `/bank/grant`.
  - **Persistence.** The window state, the hourly counter, the gate and the burn lists are saved
    on every grant and on every gate, versioned. A restart never spends a cold budget into a live
    restriction.
  - **Priorities are capacity, then order.** A click gets the full window minus headroom. Agent
    and background give up 2 burst slots. On the longest window background gives up 10 % and agent half:
    a script searches for hours, and the user's own price checks must still find room. A seen burst always holds
    back at least 1 slot on the shortest window, which may exceed the 30 % reserve cap on a 3-slot
    window (click 2, agent and background 1). Clicks are served first.
    Agent and background share one FIFO.
  - **Refusal.** Background is refused while gated, or when its wait is 1.5 s or more (no exception
    for a wait an empty window would have too: it would admit jobs a `max: 0` window never grants). Background search has a ceiling of 8 per rolling hour. The
    ceiling is shared by PoE1 and PoE2 jobs. One of the 8 on the own identity is kept for shop-watch
    while it is enabled in either game. Agent skips that ceiling.
    A click or agent request is refused past a 30 s projected wait. A refusal carries `retryAfter`.
  - **Fetch** answers at most 10 ids. The first chunk goes alone so its headers replace the seed,
    every chunk takes its own grant, and a failed chunk keeps the pages already paid for.
  - A trade **`error` body** is a typed `TradeError`, never an empty market, and no cooldown stamps it.
  - "A ladder waits out one refusal" stays a consumer rule, not a bank rule.
- **Transport interface.** The bank sends through a `TradeTransport` interface. The public code
  ships exactly one transport: the user's own account on the user's own connection. Its contract:
  `acquire(request) -> granted | refused(retryAfter) | stopped`, then send,
  then `observe(response headers)`, so the bank learns from every answer.
- **One sender per account and address.** Two programs that send on the same account break the limits for each other. A second copy
  of the daemon refuses to start on the same data folder.
- **No probe of another program.** The daemon asks no other tool whether it sends. Two members stay on the wire with one fixed value,
  as a contract only grows (TS-MOD-27): `BankStatus.guard` `not-running`, `Status.paused` null. The transport failure `one-sender`
  stays for a plugin's transport that is not ready.
- **The agent door contract** (`/v1/agent/*`) is the old pricer's: the refusal `429 {"ok":false,"error":"budget","retryAfterSec"}`
  and the `X-APT-Token` header stay, so tools written against it go on working.
- **Sent by the program:** one account, one connection, within the published rate limits, a contact in the User-Agent. Background requests are off by default in a public build (ADR-0009). poe.ninja's prices are not under that
  switch: it is not GGG.

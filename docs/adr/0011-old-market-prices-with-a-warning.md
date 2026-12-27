# ADR-0011: An old market prices with a warning

Status: accepted.

## Decision

- A page with at least `MIN_COMPARABLES` kept asks and none listed or repriced within `FRESH_MAX_DAYS`
  is `stale`. Stale keeps the status, the band and the headline (`price` = `band.low`).
  Amendment of 27.12.2026: in PoE2 the headline is the second cheapest ask, at most `band.low`; stale still changes nothing of it.
- A stale run adds one warning: `Old market: the newest of <n> comparables was listed or repriced <d>
  days ago (median <m> days). They are still for sale, so this is a ceiling. Cheapest comparable:
  <amount> <currency>. Sale speed: unknown.` Ages are whole days elapsed. The cheapest kept stranger
  ask is named as its seller listed it.
- A stale run states no sale speed.
- A thin applied anchor answers `insufficient_data`. Over a stale page it gives
  both reasons, the thin reason in `info` and the old market line in the warnings.
- In `mode: 'exact'` a stale first page prices, so it buys no tier fallback.

## Why

- Under PoE2 Instant Buyout an old ask is still buyable supply, a valid ceiling.
- Underpricing is irreversible, overpricing is reversible, so the headline stays on the ceiling side.
- A 2-day refusal leaves most items of a league weeks old with no price.

## Departure from the old pricer

The old pricer refused a stale page as `insufficient_data` with the band as information. The old-pricer
fixtures (`summarise.json`, `ladder-pure.json` exactSuggest, `d35/door.json`) keep their bytes as
copied (`packages/pricing/test/fixtures/old-pricer/PROVENANCE.md`). The tests that compare against
them expect `ok` where the old record says `stale: true`, and say so beside the comparison.

## Consequences

- A page whose kept asks carry no readable `indexed` is stale (an undated ask is never fresh) and
  prices `ok`, though nothing proves it old. Its warning says so in place of the ages: `Market age
  unknown: none of the <n> comparables carries a readable listing date, so none is proven old.`
  followed by the same ceiling, cheapest-ask and sale-speed sentences.
- A page with some dated kept asks takes its ages from the dated ones only.

## Later

- Calibrate the stale ceiling by the vanish diff (asks that disappear between checks) and the
  user's own sales.
- Weight asks by age instead of a yes/no freshness cut.

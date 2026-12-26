# Source of `tables.json`

A hand-written fake of the old PoE2 PostgreSQL archive, not a dump. No live data.

- Columns and types (`pg_type.typname`) follow the old scripts in
  `old-pricer/service-dotnet/src/Store/Pg/Scripts/`: `agent_price_items` from `0025-agent-price-items.sql`,
  `my_listings` from `0001-initial-schema.sql` with `delisted_at` from `0005-delisted-at.sql` (a subset of its
  columns), `merchant_sales` from `0009-merchant-sales.sql`, `vision_samples` from `0006-vision-samples.sql`, `meta`
  from `0001-initial-schema.sql`. `schemaversions` is DbUp's journal, skipped by the map.
- Cells hold what the fake driver hands back. `int8` values are JSON numbers so the fake orders keys numerically as
  PostgreSQL does, where the real driver hands them as strings (R5 encodes both). A `bytea` cell is base64: `cG5nLW9uZQ==`
  is the bytes `png-one`, `cG5nLXR3bw==` the bytes `png-two`.
- Rows cover R11's answered and refused runs (`no_market` written by the old code), R14's sold listing, and R15's
  skipped sale (NULL price and item).

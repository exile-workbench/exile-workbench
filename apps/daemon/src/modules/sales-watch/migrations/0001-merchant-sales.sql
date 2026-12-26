-- S12c sales-watch, data: the merchant_sales ledger, one row per sale the history endpoint served, append-only (module sales-watch).
CREATE TABLE merchant_sales (
  league TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  sold_at INTEGER NOT NULL,
  price_amount REAL NOT NULL,
  price_currency TEXT NOT NULL,
  chaos_value REAL,
  rate_divine REAL,
  rate_exalted REAL,
  item TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  archive_file TEXT NOT NULL,
  archive_offset INTEGER NOT NULL,
  archive_length INTEGER NOT NULL,
  result_index INTEGER NOT NULL,
  PRIMARY KEY (league, listing_id, sold_at)
) STRICT, WITHOUT ROWID;

CREATE INDEX merchant_sales_league_sold ON merchant_sales (league, sold_at, listing_id);

-- S12b market-watch, data: the market_watch_deferrals table, one mutable row per listing, its misses and its deferral (module market-watch).
CREATE TABLE market_watch_deferrals (
  league TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  misses INTEGER NOT NULL,
  deferred_until INTEGER NOT NULL,
  reason TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league, listing_id)
) STRICT, WITHOUT ROWID;

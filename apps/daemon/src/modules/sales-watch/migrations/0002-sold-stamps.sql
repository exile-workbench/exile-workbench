-- S12c sales-watch, data: the sold_stamps table, one row per own listing a fresh ledger row sold, append-only (module sales-watch).
CREATE TABLE sold_stamps (
  league TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  sold_at INTEGER NOT NULL,
  stamped_at INTEGER NOT NULL,
  evidence TEXT NOT NULL,
  PRIMARY KEY (league, listing_id, sold_at)
) STRICT, WITHOUT ROWID;

-- S5 store M1, data: the listing_snapshots table and its indexes (module trade).
CREATE TABLE listing_snapshots (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  league TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  query_id TEXT,
  origin TEXT NOT NULL,
  price_amount REAL,
  price_currency TEXT,
  price_type TEXT,
  indexed_at INTEGER,
  account_name TEXT,
  seller_online INTEGER,
  base_type TEXT,
  name TEXT,
  type_line TEXT,
  rarity TEXT,
  frame_type INTEGER,
  ilvl INTEGER,
  identified INTEGER,
  flags TEXT NOT NULL,
  mod_lines TEXT NOT NULL,
  archive_file TEXT NOT NULL,
  archive_offset INTEGER NOT NULL,
  archive_length INTEGER NOT NULL,
  result_index INTEGER NOT NULL
) STRICT;

CREATE INDEX listing_snapshots_league_query_id_idx ON listing_snapshots (league, query_id);
CREATE INDEX listing_snapshots_league_listing_id_ts_idx ON listing_snapshots (league, listing_id, ts);
CREATE INDEX listing_snapshots_league_base_type_ts_idx ON listing_snapshots (league, base_type, ts);

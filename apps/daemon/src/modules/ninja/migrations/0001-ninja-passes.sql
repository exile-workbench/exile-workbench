-- S8 poe.ninja for PoE2, data: the ninja_passes table and its index (module ninja, R10).
CREATE TABLE ninja_passes (
  id INTEGER PRIMARY KEY,
  league TEXT NOT NULL,
  ts INTEGER NOT NULL,
  first_download_ms INTEGER NOT NULL,
  currency_sha256 TEXT NOT NULL,
  divine_chaos REAL NOT NULL,
  exalted_per_divine REAL NOT NULL,
  types TEXT NOT NULL,
  missing TEXT NOT NULL,
  parts TEXT NOT NULL,
  prices_v INTEGER NOT NULL,
  prices TEXT NOT NULL,
  payload TEXT NOT NULL
) STRICT;

CREATE INDEX ninja_passes_league_ts_id_idx ON ninja_passes (league, ts DESC, id DESC);

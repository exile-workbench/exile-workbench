-- S29 scanner, data: the scan_runs table, append-only, one row per scanned query (module scanner).
CREATE TABLE scan_runs (
  id INTEGER PRIMARY KEY,
  scanned_at_ms INTEGER NOT NULL,
  league TEXT NOT NULL,
  query_id TEXT NOT NULL,
  asked INTEGER NOT NULL,
  alive INTEGER NOT NULL,
  complete INTEGER NOT NULL,
  error TEXT
) STRICT;

CREATE INDEX scan_runs_league_query_id_scanned_at_ms_idx ON scan_runs (league, query_id, scanned_at_ms);

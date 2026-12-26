-- S5 store M1, data: the price_checks table and its indexes (module price).
CREATE TABLE price_checks (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,
  run_id TEXT,
  replay_of INTEGER,
  league TEXT,
  origin TEXT NOT NULL,
  item_hash TEXT NOT NULL,
  item_text TEXT NOT NULL,
  rung0_hash TEXT,
  category TEXT,
  status TEXT,
  answer TEXT,
  answer_v INTEGER,
  refusal TEXT,
  searches INTEGER NOT NULL,
  fetches INTEGER NOT NULL
) STRICT;

CREATE INDEX price_checks_league_rung0_hash_ts_idx ON price_checks (league, rung0_hash, ts);
CREATE INDEX price_checks_league_item_hash_ts_idx ON price_checks (league, item_hash, ts);
CREATE INDEX price_checks_run_id_idx ON price_checks (run_id);

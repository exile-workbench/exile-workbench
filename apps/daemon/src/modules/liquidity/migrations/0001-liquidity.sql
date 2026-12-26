-- S13a learned liquidity, data: the per-key EWMA cache, its append-only samples and the consumed-runs log (module liquidity, R1).
CREATE TABLE mod_liquidity (
  league TEXT NOT NULL,
  category TEXT NOT NULL,
  stat_id TEXT NOT NULL,
  drop_ratio_ewma REAL NOT NULL,
  samples INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league, category, stat_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE liquidity_samples (
  id INTEGER PRIMARY KEY,
  gen INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  league TEXT NOT NULL,
  category TEXT NOT NULL,
  stat_id TEXT NOT NULL,
  ratio REAL NOT NULL,
  total_before INTEGER,
  total_after INTEGER,
  accepted INTEGER NOT NULL,
  source TEXT NOT NULL,
  check_id INTEGER,
  rebase_of INTEGER,
  learned_at INTEGER NOT NULL
) STRICT;

CREATE INDEX liquidity_samples_gen_key_accepted_id_idx ON liquidity_samples (gen, league, category, stat_id, accepted, id);

CREATE TABLE liquidity_runs (
  id INTEGER PRIMARY KEY,
  gen INTEGER NOT NULL,
  check_id INTEGER,
  kind TEXT NOT NULL,
  rungs INTEGER NOT NULL,
  samples INTEGER NOT NULL,
  at INTEGER NOT NULL,
  detail TEXT
) STRICT;

CREATE INDEX liquidity_runs_gen_check_id_idx ON liquidity_runs (gen, check_id);

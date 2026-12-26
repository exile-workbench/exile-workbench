-- S12a shop-watch, data: the shop_polls table, append-only, one row per walk (module shop-watch).
CREATE TABLE shop_polls (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  league TEXT NOT NULL,
  account TEXT NOT NULL,
  total INTEGER,
  searched INTEGER NOT NULL,
  resolved INTEGER NOT NULL,
  seen INTEGER NOT NULL,
  searches INTEGER NOT NULL,
  fetches INTEGER NOT NULL,
  stopped TEXT,
  baseline INTEGER NOT NULL,
  delisted INTEGER NOT NULL,
  refusal TEXT,
  collapse_total INTEGER,
  collapse_polls INTEGER,
  stamped INTEGER NOT NULL,
  added INTEGER NOT NULL,
  stock_hash TEXT NOT NULL,
  evidence TEXT NOT NULL
) STRICT;

CREATE INDEX shop_polls_league_account_id ON shop_polls (league, account, id);
CREATE INDEX shop_polls_baseline ON shop_polls (league, account, id) WHERE baseline = 1;
CREATE INDEX shop_polls_observed ON shop_polls (league, account, id) WHERE total IS NOT NULL AND collapse_polls IS NULL;

-- S34 agent, data: the agent_searches table, append-only, one row per call of the trade search door (module agent, S34 R17).
CREATE TABLE agent_searches (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  league TEXT NOT NULL,
  query_hash TEXT NOT NULL,
  shape_hash TEXT,
  query TEXT NOT NULL,
  top INTEGER NOT NULL,
  "offset" INTEGER NOT NULL,
  query_id TEXT,
  total INTEGER,
  result_ids TEXT,
  listings TEXT,
  fetch_error TEXT,
  replay_of INTEGER,
  "match" TEXT,
  purpose TEXT NOT NULL,
  build TEXT,
  searches INTEGER NOT NULL,
  fetches INTEGER NOT NULL
) STRICT;

CREATE INDEX agent_searches_league_query_hash_ts_idx ON agent_searches (league, query_hash, ts);

CREATE INDEX agent_searches_league_shape_hash_ts_idx ON agent_searches (league, shape_hash, ts);

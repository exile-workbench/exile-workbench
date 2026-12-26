-- S35 agent, data: the agent_characters table, append-only, one row per call of the character doors, GGG's bytes only in the row that fetched them (module agent, S35 R9).
CREATE TABLE agent_characters (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  game TEXT NOT NULL,
  account TEXT NOT NULL,
  name TEXT,
  status INTEGER NOT NULL,
  list TEXT,
  items TEXT,
  passives TEXT,
  body TEXT,
  fetched_at INTEGER,
  replay_of INTEGER,
  refusal TEXT
) STRICT;

CREATE INDEX agent_characters_account_name_ts_idx ON agent_characters (account, name, ts);

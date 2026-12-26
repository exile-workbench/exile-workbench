-- S29 stash, data: the stash_tabs table, one row per stash tab GGG listed, tracked being the owner's choice (module stash).
CREATE TABLE stash_tabs (
  league TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  tab_index INTEGER NOT NULL,
  colour TEXT,
  tracked INTEGER NOT NULL,
  first_seen_at_ms INTEGER NOT NULL,
  last_seen_at_ms INTEGER NOT NULL,
  PRIMARY KEY (league, id)
) STRICT, WITHOUT ROWID;

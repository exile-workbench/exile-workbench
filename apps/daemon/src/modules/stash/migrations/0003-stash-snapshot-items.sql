-- S29 stash, data: the stash_snapshot_items table, append-only, the items of one walked tab of a snapshot (module stash).
CREATE TABLE stash_snapshot_items (
  snapshot_id INTEGER NOT NULL,
  tab_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  type_line TEXT NOT NULL,
  base_type TEXT NOT NULL,
  name TEXT NOT NULL,
  frame_type INTEGER NOT NULL,
  stack_size INTEGER,
  ilvl INTEGER,
  unit_chaos REAL,
  match_kind TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, tab_id, item_id)
) STRICT, WITHOUT ROWID;

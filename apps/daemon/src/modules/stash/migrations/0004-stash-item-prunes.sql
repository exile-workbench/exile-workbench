-- S29 stash, data: the stash_item_prunes table, append-only, one row per snapshot whose items are no longer kept (module stash).
CREATE TABLE stash_item_prunes (
  snapshot_id INTEGER PRIMARY KEY,
  pruned_at_ms INTEGER NOT NULL
) STRICT;

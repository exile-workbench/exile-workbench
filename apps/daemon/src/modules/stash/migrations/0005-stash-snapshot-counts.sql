-- S29 stash, data: the priced and walked item counts on stash_snapshots, written at a complete close (module stash, TS-MOD-27).
ALTER TABLE stash_snapshots ADD COLUMN priced_items INTEGER;
ALTER TABLE stash_snapshots ADD COLUMN total_items INTEGER;

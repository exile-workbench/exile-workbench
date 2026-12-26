-- Planted for TS-DATA-10 (schema-conventions.test.ts): TEXT, REAL and ANY instants are named, an INTEGER one and a TEXT non-instant pass.
CREATE TABLE planted (
  id INTEGER PRIMARY KEY,
  seen_at TEXT NOT NULL,
  done_at_ms REAL,
  raw_at ANY,
  kept_at INTEGER NOT NULL,
  note TEXT
) STRICT;

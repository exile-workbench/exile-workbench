-- Needs 0001's table: applied out of name order this file fails.
ALTER TABLE alpha_items ADD COLUMN note TEXT;
CREATE TABLE alpha_notes (id INTEGER PRIMARY KEY, body TEXT) STRICT;

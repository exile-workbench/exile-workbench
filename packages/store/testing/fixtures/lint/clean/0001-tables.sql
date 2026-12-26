-- Additive only: new STRICT tables with a primary key.
CREATE TABLE notes (
  id INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (id)
) STRICT, WITHOUT ROWID;
create table events (seq integer primary key, kind text) without rowid, strict;
CREATE INDEX notes_body ON notes (body);

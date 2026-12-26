-- Creates its table, then fails on the insert while half_gate does not exist.
CREATE TABLE half_items (id INTEGER PRIMARY KEY) STRICT;
INSERT INTO half_gate (id) VALUES (1);

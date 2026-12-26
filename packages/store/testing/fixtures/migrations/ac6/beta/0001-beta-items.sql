-- Needs alpha's table: applied before alpha this file fails.
INSERT INTO alpha_items (id, name) VALUES (1, 'from beta');
CREATE TABLE beta_items (id INTEGER PRIMARY KEY) STRICT;

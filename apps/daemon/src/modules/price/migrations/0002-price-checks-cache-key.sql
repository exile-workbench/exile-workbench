-- S12a shop-watch, data: the price cache key columns on price_checks, the pricing rules version and the own-accounts key (module price, R30).
ALTER TABLE price_checks ADD COLUMN rules_v INTEGER;
ALTER TABLE price_checks ADD COLUMN own_key TEXT;

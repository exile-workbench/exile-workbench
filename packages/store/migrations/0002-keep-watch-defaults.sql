-- S12a, S12b (amended 26.12.2026): shop-watch and market-watch are off by default from here on. A file an older build stamped
-- keeps them as they were: this mark has the next start write the old default into settings.json (start/watch-defaults.ts).
-- A new file holds no stamp yet when its migrations run, so it gets no mark.
INSERT INTO meta (key, value, updated_at)
SELECT 'settings.watch_defaults', 'keep', updated_at FROM meta WHERE key = 'store_game';

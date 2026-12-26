# PoE2 refusal corpus: sources

Byte copies of the old pricer's refused panel asks (S19 R1). Never edit a `.txt` file: its sha256 is
listed below and the corpus test (`packages/game-data/src/refusals-corpus.test.ts`) checks it.

Source `old:agent_price_items`: database `apt_archive_poe2` of the old pricer's PostgreSQL, read once
inside `BEGIN READ ONLY` ... `ROLLBACK`. Each base64 value was decoded to bytes and written unchanged.
The query, verbatim:

```sql
SELECT id, created_at, answer::jsonb->>'error', translate(encode(convert_to(request::jsonb->>'itemText', 'UTF8'), 'base64'), E'\n', '') FROM agent_price_items WHERE purpose = 'panel' AND status >= 400 AND id <= 1468 ORDER BY id;
```

The bound `id <= 1468` holds the copy to the spec's Evidence set (52 rows, 50 at 400, 2 at 503). The
archive gained 20 newer refused panel rows after the spec was written (ids 1548-1834). They join through
the refusal-count tool's `--add` (S19 Task 8). `translate(..., E'\n', '')` only removes the line
breaks `encode` puts into its base64 output, so each row is one line.

Rows with source `price_checks` are appended by `--add` (files `price-checks-<id>.txt`).

| File | Source | Row id | Time (epoch ms) | Error | sha256 |
|---|---|---|---|---|---|
| `6.txt` | `old:agent_price_items` | 6 | 1791842952420 | `/v1/agent/price/item game poe2: no fresh poe2 rates (divine, exalted): no servable PoE2 overview of the league` | `3e7594aa1e598d219afc0636648354bd519f96d71085b88bb7e21addb6093c50` |
| `82.txt` | `old:agent_price_items` | 82 | 1792279835742 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique Gloves` | `b6ed91c0ed102db3bb86956f39ae835f25bc6299db7062a0456618a0368780a7` |
| `86.txt` | `old:agent_price_items` | 86 | 1792323769299 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique Ring` | `9f0501e4184908ce77df2cfcd6d54d89f08b653bf65dc9472a023dbe9ab9b377` |
| `87.txt` | `old:agent_price_items` | 87 | 1792323773687 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique Ring` | `9f0501e4184908ce77df2cfcd6d54d89f08b653bf65dc9472a023dbe9ab9b377` |
| `88.txt` | `old:agent_price_items` | 88 | 1792323795723 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Magic Shields` | `d927b4b777a3472311648acc9f36a6737a740eec21aec6f826b6d3ca5797ccda` |
| `89.txt` | `old:agent_price_items` | 89 | 1792323863418 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Magic Shields` | `d927b4b777a3472311648acc9f36a6737a740eec21aec6f826b6d3ca5797ccda` |
| `112.txt` | `old:agent_price_items` | 112 | 1792370997077 | `bad page price: itemText must be Advanced Mod Descriptions (Ctrl+Alt+C)` | `80664bee39e3d3da0740749c219d56e60fc88c9ec8a9b50bd7d4de01f8f99752` |
| `144.txt` | `old:agent_price_items` | 144 | 1792428741861 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Quiver` | `72fb258dfd56f63b721ee63934f269d84bf879cd766f6e21db54c0aa60fbd3bf` |
| `148.txt` | `old:agent_price_items` | 148 | 1792431619697 | `bad page price: itemText must be Advanced Mod Descriptions (Ctrl+Alt+C)` | `ff6d2c896ffdff30df92ea2f7e2aa5a16611a010865d908b6dc818ef6c3698ee` |
| `149.txt` | `old:agent_price_items` | 149 | 1792431623215 | `bad page price: itemText must be Advanced Mod Descriptions (Ctrl+Alt+C)` | `ff6d2c896ffdff30df92ea2f7e2aa5a16611a010865d908b6dc818ef6c3698ee` |
| `332.txt` | `old:agent_price_items` | 332 | 1792688629623 | `/v1/agent/price/item game poe2: no poe.ninja Fragments, Abyss, UncutGems, LineageSupportGems, Essences, SoulCores, Idols, Runes, Ritual, Expedition, Delirium, Breach overview in the newest poe2 pass: the first PoE2 pass is still downloading` | `a0f5c28ca95e2e26d202d494f63bd65ca9f7bf1f87a10f78bdfebb6836b0b527` |
| `1383.txt` | `old:agent_price_items` | 1383 | 1792861392047 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique TowerAugment` | `37e114d5d2f9540d3f3346d81e18592f5d094caaa7b45b78d2f2af89b3a31721` |
| `1384.txt` | `old:agent_price_items` | 1384 | 1792861723988 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique TowerAugment` | `37e114d5d2f9540d3f3346d81e18592f5d094caaa7b45b78d2f2af89b3a31721` |
| `1385.txt` | `old:agent_price_items` | 1385 | 1792861779317 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique TowerAugment` | `37e114d5d2f9540d3f3346d81e18592f5d094caaa7b45b78d2f2af89b3a31721` |
| `1386.txt` | `old:agent_price_items` | 1386 | 1792861779860 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique TowerAugment` | `37e114d5d2f9540d3f3346d81e18592f5d094caaa7b45b78d2f2af89b3a31721` |
| `1387.txt` | `old:agent_price_items` | 1387 | 1792861780117 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique TowerAugment` | `37e114d5d2f9540d3f3346d81e18592f5d094caaa7b45b78d2f2af89b3a31721` |
| `1388.txt` | `old:agent_price_items` | 1388 | 1792861780277 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique TowerAugment` | `37e114d5d2f9540d3f3346d81e18592f5d094caaa7b45b78d2f2af89b3a31721` |
| `1389.txt` | `old:agent_price_items` | 1389 | 1792861780430 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique TowerAugment` | `37e114d5d2f9540d3f3346d81e18592f5d094caaa7b45b78d2f2af89b3a31721` |
| `1390.txt` | `old:agent_price_items` | 1390 | 1792861780560 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique TowerAugment` | `37e114d5d2f9540d3f3346d81e18592f5d094caaa7b45b78d2f2af89b3a31721` |
| `1391.txt` | `old:agent_price_items` | 1391 | 1792861780699 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique TowerAugment` | `37e114d5d2f9540d3f3346d81e18592f5d094caaa7b45b78d2f2af89b3a31721` |
| `1392.txt` | `old:agent_price_items` | 1392 | 1792861784243 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique TowerAugment` | `a46beb651d7870041fab43eccd25af8e58389e98ed02e153d6ebd3ab90c708be` |
| `1393.txt` | `old:agent_price_items` | 1393 | 1792861784614 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique TowerAugment` | `a46beb651d7870041fab43eccd25af8e58389e98ed02e153d6ebd3ab90c708be` |
| `1394.txt` | `old:agent_price_items` | 1394 | 1792861785930 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique TowerAugment` | `37e114d5d2f9540d3f3346d81e18592f5d094caaa7b45b78d2f2af89b3a31721` |
| `1395.txt` | `old:agent_price_items` | 1395 | 1792861787097 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique TowerAugment` | `37e114d5d2f9540d3f3346d81e18592f5d094caaa7b45b78d2f2af89b3a31721` |
| `1396.txt` | `old:agent_price_items` | 1396 | 1792861787542 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unique TowerAugment` | `37e114d5d2f9540d3f3346d81e18592f5d094caaa7b45b78d2f2af89b3a31721` |
| `1399.txt` | `old:agent_price_items` | 1399 | 1792862292173 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unidentified Magic Body Armour` | `9a7be6ba77a196b51b464c3d5d0e08eb816367c00984201ef44b9c5e9b266fcf` |
| `1402.txt` | `old:agent_price_items` | 1402 | 1792862324037 | `bad agent price: /v1/agent/price/item game poe2: an unidentified rare is priced by the exact path, which is not ported for poe2` | `43bb959b4d92f29b6b3e003e75a422c9c0ac40d9cad43d2d721a05bfa2619214` |
| `1404.txt` | `old:agent_price_items` | 1404 | 1792862337420 | `bad agent price: /v1/agent/price/item game poe2: an unidentified rare is priced by the exact path, which is not ported for poe2` | `f35fc61c163dd6f0b034e1306bef88088239ec98aa44bf2dce68a5ec64c0472f` |
| `1405.txt` | `old:agent_price_items` | 1405 | 1792862338711 | `bad agent price: /v1/agent/price/item game poe2: an unidentified rare is priced by the exact path, which is not ported for poe2` | `f35fc61c163dd6f0b034e1306bef88088239ec98aa44bf2dce68a5ec64c0472f` |
| `1406.txt` | `old:agent_price_items` | 1406 | 1792862339327 | `bad agent price: /v1/agent/price/item game poe2: an unidentified rare is priced by the exact path, which is not ported for poe2` | `f35fc61c163dd6f0b034e1306bef88088239ec98aa44bf2dce68a5ec64c0472f` |
| `1409.txt` | `old:agent_price_items` | 1409 | 1792862343695 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Wombgifts` | `c69e1238849a8dfdf9b0113f59142fbdc5ef4466f258fa3339bc95b556dfbe6f` |
| `1410.txt` | `old:agent_price_items` | 1410 | 1792862344836 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Wombgifts` | `c69e1238849a8dfdf9b0113f59142fbdc5ef4466f258fa3339bc95b556dfbe6f` |
| `1411.txt` | `old:agent_price_items` | 1411 | 1792862345265 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Wombgifts` | `c69e1238849a8dfdf9b0113f59142fbdc5ef4466f258fa3339bc95b556dfbe6f` |
| `1412.txt` | `old:agent_price_items` | 1412 | 1792862345491 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Wombgifts` | `c69e1238849a8dfdf9b0113f59142fbdc5ef4466f258fa3339bc95b556dfbe6f` |
| `1417.txt` | `old:agent_price_items` | 1417 | 1792862365093 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unidentified Magic Map` | `1069eacf9bb5df1b99f1ede85343aa9396cb2a6b238cb7c81d2788fe66e046dc` |
| `1420.txt` | `old:agent_price_items` | 1420 | 1792862368910 | `bad agent price: /v1/agent/price/item game poe2: item kind not ported: Unidentified Magic Body Armour` | `9a7be6ba77a196b51b464c3d5d0e08eb816367c00984201ef44b9c5e9b266fcf` |
| `1425.txt` | `old:agent_price_items` | 1425 | 1792862382616 | `bad agent price: /v1/agent/price/item game poe2: an unidentified rare is priced by the exact path, which is not ported for poe2` | `43bb959b4d92f29b6b3e003e75a422c9c0ac40d9cad43d2d721a05bfa2619214` |
| `1426.txt` | `old:agent_price_items` | 1426 | 1792862384830 | `bad agent price: /v1/agent/price/item game poe2: an unidentified rare is priced by the exact path, which is not ported for poe2` | `43bb959b4d92f29b6b3e003e75a422c9c0ac40d9cad43d2d721a05bfa2619214` |
| `1427.txt` | `old:agent_price_items` | 1427 | 1792862385373 | `bad agent price: /v1/agent/price/item game poe2: an unidentified rare is priced by the exact path, which is not ported for poe2` | `43bb959b4d92f29b6b3e003e75a422c9c0ac40d9cad43d2d721a05bfa2619214` |
| `1444.txt` | `old:agent_price_items` | 1444 | 1792862425406 | `bad page price: itemText must be Advanced Mod Descriptions (Ctrl+Alt+C)` | `10e9d3985032ed5d9db66dac7e409807d87c22fe443910e9c2fdb9575870c4be` |
| `1445.txt` | `old:agent_price_items` | 1445 | 1792862430710 | `bad page price: itemText must be Advanced Mod Descriptions (Ctrl+Alt+C)` | `10e9d3985032ed5d9db66dac7e409807d87c22fe443910e9c2fdb9575870c4be` |
| `1446.txt` | `old:agent_price_items` | 1446 | 1792862442451 | `bad page price: itemText must be Advanced Mod Descriptions (Ctrl+Alt+C)` | `0617f78de060844b35836ea0ab83132ded5d736420d5bf0cbf7c4455ec9bcf99` |
| `1447.txt` | `old:agent_price_items` | 1447 | 1792862444171 | `bad page price: itemText must be Advanced Mod Descriptions (Ctrl+Alt+C)` | `0617f78de060844b35836ea0ab83132ded5d736420d5bf0cbf7c4455ec9bcf99` |
| `1448.txt` | `old:agent_price_items` | 1448 | 1792862444826 | `bad page price: itemText must be Advanced Mod Descriptions (Ctrl+Alt+C)` | `0617f78de060844b35836ea0ab83132ded5d736420d5bf0cbf7c4455ec9bcf99` |
| `1449.txt` | `old:agent_price_items` | 1449 | 1792862445183 | `bad page price: itemText must be Advanced Mod Descriptions (Ctrl+Alt+C)` | `0617f78de060844b35836ea0ab83132ded5d736420d5bf0cbf7c4455ec9bcf99` |
| `1450.txt` | `old:agent_price_items` | 1450 | 1792862454109 | `bad page price: itemText must be Advanced Mod Descriptions (Ctrl+Alt+C)` | `0617f78de060844b35836ea0ab83132ded5d736420d5bf0cbf7c4455ec9bcf99` |
| `1462.txt` | `old:agent_price_items` | 1462 | 1792873439087 | `bad agent price: /v1/agent/price/item game poe2: unmapped lines: skill line: Grants Skill: Level 10 Skeletal Warrior Minion (Max Level 13)` | `0617f78de060844b35836ea0ab83132ded5d736420d5bf0cbf7c4455ec9bcf99` |
| `1464.txt` | `old:agent_price_items` | 1464 | 1792873961081 | `bad agent price: /v1/agent/price/item game poe2: unmapped lines: skill line: Grants Skill: Level 10 Skeletal Warrior Minion (Max Level 13)` | `0617f78de060844b35836ea0ab83132ded5d736420d5bf0cbf7c4455ec9bcf99` |
| `1465.txt` | `old:agent_price_items` | 1465 | 1792873967936 | `bad agent price: /v1/agent/price/item game poe2: unmapped lines: skill line: Grants Skill: Level 10 Skeletal Warrior Minion (Max Level 13)` | `0617f78de060844b35836ea0ab83132ded5d736420d5bf0cbf7c4455ec9bcf99` |
| `1466.txt` | `old:agent_price_items` | 1466 | 1792873969363 | `bad agent price: /v1/agent/price/item game poe2: unmapped lines: skill line: Grants Skill: Level 10 Skeletal Warrior Minion (Max Level 13)` | `0617f78de060844b35836ea0ab83132ded5d736420d5bf0cbf7c4455ec9bcf99` |
| `1467.txt` | `old:agent_price_items` | 1467 | 1792873969813 | `bad agent price: /v1/agent/price/item game poe2: unmapped lines: skill line: Grants Skill: Level 10 Skeletal Warrior Minion (Max Level 13)` | `0617f78de060844b35836ea0ab83132ded5d736420d5bf0cbf7c4455ec9bcf99` |
| `1468.txt` | `old:agent_price_items` | 1468 | 1792873970214 | `bad agent price: /v1/agent/price/item game poe2: unmapped lines: skill line: Grants Skill: Level 10 Skeletal Warrior Minion (Max Level 13)` | `0617f78de060844b35836ea0ab83132ded5d736420d5bf0cbf7c4455ec9bcf99` |

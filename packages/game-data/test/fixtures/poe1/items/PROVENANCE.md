# PoE1 item copies (S23 Task 6)

Ctrl+Alt+C copies, one per R10 route (AC8) plus the three-unique base (AC9). A copied file is a byte copy of the old
pricer's `test-items/` file (read-only reference), its sha256 below. A synthetic file is written for this plan
(`"copies": "synthetic"`) from the game's copy layout; its text is not verified against a live copy.

| File | Source | sha256 |
|---|---|---|
| `01-chaos-orb-stack.txt` | synthetic | `42063ce84b52a190b609d4c0742d931af9eb86cfa863371b40402651e7f209cf` |
| `02-divination-card.txt` | old: test-items/divcard-no-ninja-price.txt | `bf7a60414b34a2a1eb2a1c0be4c001d773c8b3176fee3daba207bbf47aedc054` |
| `03-unid-unique-resolved.txt` | old: test-items/unique-unidentified.txt | `d27d2ee0a0f689570a5d88a24764c5b551f77eacc7c2c32aca76f7c1a65128de` |
| `04-unid-unique-unresolved.txt` | old: test-items/unique-unidentified-multi.txt | `e1e80bda75943b660baee699273e7b42d39241c900e15ef1f2388cea995ee925` |
| `05-unid-rare.txt` | old: test-items/axe-unidentified-rare.txt | `db1eeb9ec3f9468be1ad4d2c140842276fbf7189adebfce2a5150eeefd889d00` |
| `06-forbidden-tome.txt` | old: test-items/forbidden-tome-83.txt | `3a7eb3da087c97025d4db83c7ccb2dcbc430beacd265ac700ffc4265fcc283ad` |
| `07-mercenary-warrant.txt` | old: test-items/mercenary-warrant-83.txt | `294e5fb1015e58933e8c82feec012473295b27e96f6a0ad3bb09af59fdc85129` |
| `08-gem.txt` | synthetic | `3bd7d8667fd5613d4751632f70082731909f5fa2b656247da229ed3bf97d0b20` |
| `09-corpse.txt` | synthetic | `0b958187415083cebbad88824531af7d6898d12602a59810f9a009eb521e8edf` |
| `10-captured-beast.txt` | synthetic | `e768ac46557dc72319b30d4dad96f4463da77c54008451ec310aa8297ed82a06` |
| `11-rare.txt` | old: test-items/boots-mid.txt | `bc6f54e908631e2aae2adeb9bbf68343143afe1760cd174e7f2e990361457559` |
| `12-identified-unique.txt` | old: test-items/kaoms-heart-1000.txt | `4803cbde880109bccd8b36f5892ecc3cb21839e33a5e814490ab25615a295c6f` |
| `13-normal-base.txt` | synthetic | `9da8ac3c64d77bd43ec005ce261dbd3da962f017f4806aa03640ee33ea5cdf42` |
| `14-quest-item.txt` | synthetic | `25f4c866d59c78b0b6acf216e66514188b05ce86c2119031e5505408d5b452b0` |
| `15-unid-unique-three.txt` | synthetic: 03 with the base line Blood Raiment | `8862412829dad91ad9ced3799d383e5fd54b65fa4c18eaf997b5fc3a414ed479` |
| `16-viscera.txt` | synthetic, 09.12.2026 (S23 R10a): no live 3.30 copy yet. Layout from what APT's parser reads (`apt: Parser.ts` parseNamePlate with no rarity line, parseViscera's slot section, parseCategoryByHelpText's `VISCERA_HELP`, parseModifiers) and PoB1's reader (`vendor/pob1/src/Classes/Item.lua` "itemClass == Viscera and not rarity"); name, mod and roll range from `vendor/pob1/src/Data/Viscera.lua` (`Greater Brute's Arm`, `(4-6)% increased Strength`) and poe.ninja's Covens `Viscera` line of 09.12.2026 (`#% increased Strength`). The `{ Implicit Modifier — Attribute }` header is a guess; the line carries no ` (implicit)` suffix because APT at the pin reads no stat from a line ending in it under a header | `9af24b8dcf4fb08ea0779c19b051e13d681a0f5b59a83aa8c03997e6de9ec97a` |

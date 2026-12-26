# Source of the PoE2 corpus

Byte copies from the old pricer repo `old-pricer/` at commit
`6348fa105c959180e2e292a2d7d35c283bf39de6` (`git -C <old repo> log -1 --format=%H`), never edited
except as noted below. Sources below are relative to its root. `src/corpus.test.ts` checks every row.

- `items/`: `contract-fixtures/poe2/items/`, 251 files (250 item texts and `sources.json`, its archive paths shortened, the
  listing archive of 197 of them).
- `expected/`: `contract-fixtures/poe2/expected/`, 250 files, one per item text. Owner decision D38:
  each `rung0.body` with `bodyError: null` (249) carries S4 R5's `misc_filters.filters.identified`
  (`"true"`, or `"false"` on an unidentified item) as the first misc member, the group added last
  where the old body had none. Owner decision D38 (28.10): the `rung0.body` of the three items the
  old door prices by its exact search (`spec-hand-magic-waystone`, `spec-hand-unique-charm`,
  `spec-rare-map`) is that door's own body, `Poe2Rung0Pipeline.RunForDoor` of the commit above run
  over the item text with the corpus options, never EE2's ladder preset. The sha256 column is of
  the edited files.
- EE2 pin `d95f53e1` -> `be294a96` (29.11.2026): 122 `expected/` files take EE2's new `parsed`,
  `filters` and `stats` (and 3 their `rung0.body`), each change one of these upstream commits; no
  `rung0.stats` changed.
  - D-EE2-1 (1631ee20, crit chance in hundredths): the weapon crit pseudo row's `roll.dp` is `2` and
    its bounds keep two places; a parsed explicit crit stat's `roll.dp` is `2`. Rung 0 reads a
    numeric `dp` as a decimal roll (`stat-selection.ts`). 11 files: `spec-bow-fractured`,
    `spec-bow-rare-item`, `spec-bow-three-augments`, `spec-crossbow-all-modifier-types`,
    `spec-crossbow-high-damage`, `spec-hand-one-hand-mace-lightning`,
    `spec-hand-quarterstaff-physical`, `spec-hand-talisman`,
    `spec-hand-two-hand-mace-corrupted-sockets`, `spec-hand-two-hand-sword-corrupted-low-quality`,
    `spec-magic-item`.
  - D-EE2-2 (9cca3261, charm base type): a charm's relaxed category is disabled, so its body
    searches its base type, not `flask.charm`: `spec-game-magic-charm`,
    `spec-hand-magic-charm-quality-23` (filters and body).
  - D-EE2-3 (9cca3261, `searchInRange = 0` for relics): a magic relic's stat minimums are its own
    values, 5 -> 6 and 9 -> 10: `spec-game-magic-relic` (stats and body).
  - D-EE2-4 (f415a716 `available` sockets, be294a96 the filter reads it): `filters.augmentSockets`
    now counts the unfilled socket slots EE2 pads to the base's maximum, so 109 modifiable items
    with no `Sockets:` line gain a disabled filter at that maximum and `spec-hand-normal-bow` (one
    socket of two) goes 1 -> 2, disabled. A disabled filter is never sent: no body changed. The
    pricing input's `filters` still carry it and `rung0Hash` hashes them (`rung0-hash.ts:37`), so
    about 110 items get a new rung-0 hash: the 48 h ask cache misses once for each and their
    `price_checks` rows start a new `(league, rung0_hash)` series. Nothing is lost.
  - D-EE2-5 (2e86db4d data update): `en/stats.ndjson` gives `stat_731781020` a fractured trade id:
    `belt-0c0861dcc444`, `belt-f10ac7961e6f` (parsed only).
- EE2 pin `be294a96` -> `0b6b65cb` (09.12.2026, the vendor-repin runbook): 249 `expected/` files
  take EE2's new `parsed`, `filters` and `stats`, 93 their `rung0.stats`, 95 their `rung0.body`; each change
  is one of these upstream commits.
  - D-EE2-6 (e131141f, twice corrupted): `parsed.isCorrupted` is an object present only on a corrupted
    item; the corpus harness records it as the old boolean. Every preset's `filters.corrupted` gains
    `twice: false` (247 files). EE2 sends `misc_filters.twice_corrupted` `false` for a once-corrupted
    item and nothing for a twice-corrupted or clean one (`renderer/src/web/price-check/trade/
    pathofexile-trade.ts:812-822` at `0b6b65cb`); our query builder follows it (D44, `misc-flags.ts`),
    so the 9 corrupted items' `rung0.body` gain `"twice_corrupted":{"option":"false"}` (e.g.
    `belt-b607149d0b95`, `spec-bow-three-augments`, `spec-crossbow-all-modifier-types`) and their
    rung-0 hash changes. The vendored source names the filter id; the trade site's acceptance of it is
    not checked live.
  - D-EE2-7 (0b6b65cb, magic rarity on exact): `filters.rarity` carries `disabled: false` (236 files) or
    `true` (`spec-game-magic-relic`); the three magic flasks search rarity `nonunique`, not `magic`
    (`spec-hand-magic-flask-enchant`, `spec-hand-magic-life-flask`, `spec-hand-magic-mana-flask`).
  - D-EE2-8 (ccdd91b8 "Data format fixes"): `en/stats.ndjson` drops 111 trade ids from 41 stat refs
    (a ref that named a local and a global id keeps one), so a rung-0 count group of two ids becomes
    one id: `explicit.stat_3917489142+explicit.stat_2306002879` -> `explicit.stat_3917489142` (33
    files), `explicit.stat_691932474+explicit.stat_803737631` -> `explicit.stat_803737631` (26) and
    seven more pairs; 93 files change `rung0.stats` and 95 `rung0.body`, so their rung-0 hash changes.
  - D-EE2-9 (ccdd91b8, an upstream regression): the movement-speed stat's `Players have` matcher moves
    to its own row, which alone holds the sanctum id, so the relic line `6(5-6)% increased Movement
    Speed` is an unknown modifier and `spec-game-magic-relic` refuses (`unmapped-lines`): `rung0.bodyError` records that refusal,
    its old body is kept for the day upstream reads the line again.
  - D-EE2-10 (420f2a60, the online filter saved from upstream): `filters.trade.listed` is `null`, not
    absent (249 files); no body changed by it.
  - D-EE2-11 (aa52f640 "data update for 1.0"): `en/stats.ndjson` renames 64 stat texts, so five pre-1.0
    lines are unknown modifiers and their copies refuse (`unmapped-lines`, `rung0.bodyError`, old body
    kept): `Allocates Serrated Edges` (`amulet-e6a829605f59`), `increased Crossbow Reload Speed`
    (`jewel-800559d21386`), `increased Charges` (`spec-game-magic-charm`,
    `spec-hand-magic-charm-quality-23`), `Surpassing chance to fire an additional Arrow`
    (`spec-hand-rare-quiver`); `Chance to gain a Charge when you kill an enemy` is unknown on
    `spec-hand-unique-charm` too (7 files change `parsed`, `stats`, 4 `rung0.stats`). `en/items.ndjson`
    drops the bases Wyrm Quarterstaff and Ultra Greatsword, so `spec-hand-quarterstaff-physical` and
    `spec-hand-two-hand-sword-corrupted-low-quality` are EE2 parse errors (`item.unknown`); it moves 40
    shield bases to the category `Targe`, so `spec-hand-shield-hybrid-block` (Venerable Defender) parses
    and searches as `Targe`.
  - D-EE2-12 (our data supplement, S6 R14 of 13.12.2026, no upstream commit): five stats EE2 knows gain a mod
    type the trade site lists and EE2's row lacks, so `parsed.newMods[].stats[].trade.ids` holds it too:
    `rune.stat_2881298780` (10 lines), `implicit.stat_3033371881` (5 lines), `desecrated.stat_731781020`,
    `fractured.stat_3954735777` and `implicit.stat_55876295` (19 files in all, additions only; no filter,
    stat, rung-0 selection or body changed).
  - D-EE2-13 (our ee2/0012, S6 R14 of 13.12.2026, no upstream commit): a talisman's physical dps is searched:
    `spec-hand-talisman` (its property row, rung-0 selection and body).
  - D-EE2-14 (our ee2/0012, the same amendment): the 20% quality minimums of armour, evasion, energy shield and
    physical dps stand at or under the number the trade site shows for the item: 16 files. 14 bodies change, 13 by one
    minimum 1 lower and `spec-magic-item` by its pdps 2 lower; in `spec-bow-rare-item` (pdps 1 lower) and
    `spec-hand-one-hand-mace-lightning` (pdps 2 lower) only a row the search leaves out moves.
  - D-EE2-15 (949d4a76, EE2's data update of 13-16.12.2026 over aa52f640): EE2's own rows now hold the trade ids
    that D-EE2-12's supplement added, in EE2's order (`desecrated` before `crafted`): the key order of
    `parsed.newMods[].stats[].stat.trade.ids` changes in 18 files (belts, body armours, boots, gloves, a helmet, a bow),
    the content does not (checked against the old files with the keys sorted).
  - D-EE2-16 (66029a3d "Shield types"): the data's `Shield` category is the tower shield (`armour.towershield`), a
    `Targe` is `armour.targe`, a `CrestShield` is `armour.crestshield` (EE2's `CATEGORY_TO_TRADE_ID`; the one id
    `armour.shield` is gone): `rung0.body` of `spec-hand-magic-shield` (`armour.shield` to `armour.towershield`) and
    `spec-hand-shield-hybrid-block` (a Targe, `armour.targe`). The three ids answer 200 live (19.12.2026, S6 R15 amendment).
  - D-EE2-17 (de369320 "Delete the cannons"): a crossbow that is no cannon gains a `not` stat filter for the implicit
    `Cannot load or fire Ammunition` (`implicit.stat_3663551379`, hidden in the relaxed preset): `stats` of
    `spec-crossbow-all-modifier-types` and `spec-crossbow-high-damage`; their `rung0.stats` and `rung0.body` do not move.
  - D-EE2-18 (create-item-filters.ts, 949d4a76): a magic relic's rarity filter is enabled (`filters.rarity.disabled`
    `false`): `spec-game-magic-relic`.
  - D-EE2-19 (create-presets.ts, 949d4a76 over aa52f640): a non-unique waystone takes the exact preset like a relic or
    a tablet, so `filters.fractured` is `false` and the body asks `fractured_item` `false`: `spec-hand-magic-waystone`,
    `spec-rare-map` (`filters.fractured`, `rung0.body`). Both copies start their property section with `Revives
    Available`; EE2's own 4650bea2 reads a waystone by a leading `Monster Level` line, so `ee2/0013` takes a section
    with either line and both still read as maps (tier, revives, pack size, drop chance unchanged).
  - D-EE2-20 (S6 R18, no upstream commit): a fractured line EE2 hides inside a total or a dps row is
    searched by its own `fractured.` id beside it: `rung0.stats` and `rung0.body` of `amulet-f95f026cd5e4`,
    `spec-bow-fractured`, `spec-crossbow-high-damage`.
  - D-EE2-21 (ours, 25.12.2026, S6 R18, no upstream commit): a whole minimum EE2 rounds one step under a roll of 5 or less
    is the roll itself (3 -> 4, 2 -> 3, 1 -> 2): `rung0.body` of `amulet-df65164956cd`, `gloves-ad72e4d5cfd7`,
    `jewel-2f182504c1a0`, `jewel-a64fb1cd34fb`, `jewel-a9b0318e5b57`, `jewel-b4bd5678ef9c`, `jewel-dcfec62c198c`,
    `jewel-fd31041c8bcb`, `ring-d2e7e0a76e4c`, `spec-hand-unique-jewel-help`, `spec-hand-unique-jewel-radius`. `stats`,
    EE2's own rows, are unchanged.
- `tfx/`: the 68 `service-dotnet/tests/fixtures/poe2/*.txt` (the folder's JSON files and
  `pseudo-arms/` are not copied).

| Fixture | Source | sha256 |
| ------- | ------ | ------ |
| `items/amulet-048cf821451a.txt` | `contract-fixtures/poe2/items/amulet-048cf821451a.txt` | `b5285819fcb91c957423d38632e11f8fa6273e32c6f69a36502c7ec484c03a52` |
| `items/amulet-0b85224a28be.txt` | `contract-fixtures/poe2/items/amulet-0b85224a28be.txt` | `113fb19bc9cbefe4535e53b131b57b79dd481ac18fb67b11f1311f32a1fef6d6` |
| `items/amulet-17f0b0c5ed6e.txt` | `contract-fixtures/poe2/items/amulet-17f0b0c5ed6e.txt` | `5ac9cdb2da50b2c6d98af7ca0b8fc416e80127ceed1c103daae1f0228b46db21` |
| `items/amulet-1985013948c1.txt` | `contract-fixtures/poe2/items/amulet-1985013948c1.txt` | `ff1d4b83da7dd63ddeea9e47898fce589c4c001ca4b33741474915aaaceb1135` |
| `items/amulet-24d59a0c9d87.txt` | `contract-fixtures/poe2/items/amulet-24d59a0c9d87.txt` | `5f44400a13639ee8d5148f01aa05a7bc505521ca92c8b8723fdc2c0e76b6a3cd` |
| `items/amulet-37450f583c87.txt` | `contract-fixtures/poe2/items/amulet-37450f583c87.txt` | `b98bbbdd5d7548be7c063221f8b12d844cffb759513f495a314b683b188d6799` |
| `items/amulet-3c621b2ac5b0.txt` | `contract-fixtures/poe2/items/amulet-3c621b2ac5b0.txt` | `e6b221a80e521dcec7f66e7ea51f6cd5ca742df90fca07b13d6ecbc8921690ff` |
| `items/amulet-4c460121b4b5.txt` | `contract-fixtures/poe2/items/amulet-4c460121b4b5.txt` | `6f54d5b0661ef21a77167b38eccb24070941790b6b7fd7819066d0b1d10ec59d` |
| `items/amulet-541c3ddee2bf.txt` | `contract-fixtures/poe2/items/amulet-541c3ddee2bf.txt` | `024303086e4f062c4f3f6da8a05bb7fef4be059c2c70fc7e435211c495602e3d` |
| `items/amulet-66fe9de039cb.txt` | `contract-fixtures/poe2/items/amulet-66fe9de039cb.txt` | `31c77d136189fc6bdf1968e6303f664895a90019def3c885e6a9830fdb582e35` |
| `items/amulet-68e30986428e.txt` | `contract-fixtures/poe2/items/amulet-68e30986428e.txt` | `e450cadde017a833cc254703b3d85f02452ffbd8bf3a72d428f96c20d99d09ff` |
| `items/amulet-6b86f3a6673a.txt` | `contract-fixtures/poe2/items/amulet-6b86f3a6673a.txt` | `3746fa6f548fab0f194f9e1b3eed5b6b700dd86da126fb2ce53b9afed7dfe4d3` |
| `items/amulet-6c1cb74e5b87.txt` | `contract-fixtures/poe2/items/amulet-6c1cb74e5b87.txt` | `549a9f917bcb1fce874e7244f548c746292775180a4a9a5a2afdb19b91e5c195` |
| `items/amulet-6d21ab35872c.txt` | `contract-fixtures/poe2/items/amulet-6d21ab35872c.txt` | `cbdd52d230342ae3c992b9e3cee2ec11abcd523e50a69f13d443adb47a9ecfa1` |
| `items/amulet-76cecddc8101.txt` | `contract-fixtures/poe2/items/amulet-76cecddc8101.txt` | `42b38611d86e2b820ea2c25acd4003e1fc74238b3a2d9eca7646ec9be1a63dde` |
| `items/amulet-8255ae79e984.txt` | `contract-fixtures/poe2/items/amulet-8255ae79e984.txt` | `6d991eaa7a95401eb201abb479e2335f61422c69bd68fb1332d37a81065d682e` |
| `items/amulet-8536b0f8cdb3.txt` | `contract-fixtures/poe2/items/amulet-8536b0f8cdb3.txt` | `0de6b39ffd187c80f416d1ce58d8c32e439ac3c7890a5e519fef0a44a2833dc1` |
| `items/amulet-a2c309e5c04c.txt` | `contract-fixtures/poe2/items/amulet-a2c309e5c04c.txt` | `6ce6a66ce152519ce03b437afe995f78e805fcdca5b698c2952630e59ca1751f` |
| `items/amulet-afb040f713e2.txt` | `contract-fixtures/poe2/items/amulet-afb040f713e2.txt` | `0e9ed0379c33e041821725c7b507d1fb788e9d88d84d6bf97979c6d58c6d90f3` |
| `items/amulet-b1243ae7522d.txt` | `contract-fixtures/poe2/items/amulet-b1243ae7522d.txt` | `cc9b399b417c778c8a94b69e4a2625474a4132a64a2da577dcc53b5626c5b1e5` |
| `items/amulet-c6459b3fec0f.txt` | `contract-fixtures/poe2/items/amulet-c6459b3fec0f.txt` | `91fee09c0af06c9851cf4b8e6706f3eda4ddde4b5dced4a40b86ca211b966cf4` |
| `items/amulet-c9288a09a7b4.txt` | `contract-fixtures/poe2/items/amulet-c9288a09a7b4.txt` | `410b1539ab6c1ec34e8e9abc613ac378a8b06fb6f13355b4edd21737ab2b3398` |
| `items/amulet-d43dfb7ea8a4.txt` | `contract-fixtures/poe2/items/amulet-d43dfb7ea8a4.txt` | `9b1ade8f5a158f328ab509fa447b733b3e2e7151632b2cc010dd5d1e16c870fd` |
| `items/amulet-df65164956cd.txt` | `contract-fixtures/poe2/items/amulet-df65164956cd.txt` | `2117da698415a8813f7e4fa8a3bdb8c6cdbacbc4b51be7f0dd5738c57ed40824` |
| `items/amulet-e6a829605f59.txt` | `contract-fixtures/poe2/items/amulet-e6a829605f59.txt` | `4cd0d06627f3ee18d06bfff20efea06edc6a1c665c6a05aa05f9f27b8cb57077` |
| `items/amulet-f95f026cd5e4.txt` | `contract-fixtures/poe2/items/amulet-f95f026cd5e4.txt` | `b1517b9ae69a05ebb0ed50604234816ce35e6e846395ddb24d97689488823e3a` |
| `items/amulet-fa1bbb423753.txt` | `contract-fixtures/poe2/items/amulet-fa1bbb423753.txt` | `fe4969af41f8fee4f71ac5565158c2eb7b2ac2ee691ea24f095da9b50cad6a82` |
| `items/amulet-fe840816cb54.txt` | `contract-fixtures/poe2/items/amulet-fe840816cb54.txt` | `c3e5ef9c14680f9621bbfd253d78406aff5bbf31d77f5032804b07b929ed43cc` |
| `items/amulet-ffc3389a72aa.txt` | `contract-fixtures/poe2/items/amulet-ffc3389a72aa.txt` | `a3856b232f2dac282257500730c6bc84620e738771444d27c6fadce2523ab9da` |
| `items/belt-043d3e626762.txt` | `contract-fixtures/poe2/items/belt-043d3e626762.txt` | `c243de0a6be6686b39e8ca8a0d293686116cd31db2279995899bf19934bcf8c4` |
| `items/belt-0c0861dcc444.txt` | `contract-fixtures/poe2/items/belt-0c0861dcc444.txt` | `6012dd4e39229a536b2351d05d0386806553a3c4e3442d309a8c8bbd7cf302a6` |
| `items/belt-193e3dc3a27d.txt` | `contract-fixtures/poe2/items/belt-193e3dc3a27d.txt` | `2c35edb994dbb3beb5192ba4d7a10018928c3255963072e14c9bdc6d5f5cf9fb` |
| `items/belt-2364134201a2.txt` | `contract-fixtures/poe2/items/belt-2364134201a2.txt` | `876386b88f1826de7df506ab1bca011b71f285045c0fd501c43d041d12e90df5` |
| `items/belt-375ffd8c6d31.txt` | `contract-fixtures/poe2/items/belt-375ffd8c6d31.txt` | `9d612599785825582101fd4cda31286a09bf619aac768cbf2e9bdcc6c811e096` |
| `items/belt-502455787f28.txt` | `contract-fixtures/poe2/items/belt-502455787f28.txt` | `ebd77cc0e88e3f84591e396015bf756d56e365d59b6a6590a295fd2f83754327` |
| `items/belt-50544a0e00d3.txt` | `contract-fixtures/poe2/items/belt-50544a0e00d3.txt` | `72e33af910c6f41890196b50757daeb79e845f70b3df581859953da3a77ff2bc` |
| `items/belt-50ccb331f346.txt` | `contract-fixtures/poe2/items/belt-50ccb331f346.txt` | `178da9c06938e89d7df9a06c68c21d758ddcf50082664ca41842d6d8e00cc71d` |
| `items/belt-578658d7b533.txt` | `contract-fixtures/poe2/items/belt-578658d7b533.txt` | `7559808f55534425ae6bdde5f082ccc0cc17756a6379f2b6fa52a55bfc7f6353` |
| `items/belt-64f4fc682dec.txt` | `contract-fixtures/poe2/items/belt-64f4fc682dec.txt` | `1f49a315c1b6d3710bb9855da072bf848ab5e4b039cf2040e444b0a52cd50ee9` |
| `items/belt-81080511d9ca.txt` | `contract-fixtures/poe2/items/belt-81080511d9ca.txt` | `517c1736216d495f5596115aba98a964b048b5bd92b973c44cb461cfc4189424` |
| `items/belt-8a97f3325487.txt` | `contract-fixtures/poe2/items/belt-8a97f3325487.txt` | `0307284257c36e35db906c91552dc19c2c2ecb8ca6fcc59acf8e43f9d84399a5` |
| `items/belt-92cd6bc20c68.txt` | `contract-fixtures/poe2/items/belt-92cd6bc20c68.txt` | `a7de275af7dab19ae08bc2cdd1b9c32c2d6b9eae084fd153e3b9e3d0f64678f0` |
| `items/belt-9ee504010a77.txt` | `contract-fixtures/poe2/items/belt-9ee504010a77.txt` | `9c5d15fd021c8af1ca84ce03121692f25e949d19c832c0d3a1d7805482566a9e` |
| `items/belt-9eecde6334d6.txt` | `contract-fixtures/poe2/items/belt-9eecde6334d6.txt` | `9a4b8a495169e1d3fdf210b0426abd113a14fe7df5a7bcf80bd0b5030cd9f41c` |
| `items/belt-b607149d0b95.txt` | `contract-fixtures/poe2/items/belt-b607149d0b95.txt` | `c300c4370248546f2198efdcbc6af6aace14e6d62ce3baba4dde675e719e842a` |
| `items/belt-b6ea31791ba8.txt` | `contract-fixtures/poe2/items/belt-b6ea31791ba8.txt` | `79829fe4471609815bb4dccc06561e611fc718fb54b9e5d9176aea90b23555b4` |
| `items/belt-b7b9bb40ffd3.txt` | `contract-fixtures/poe2/items/belt-b7b9bb40ffd3.txt` | `832381ed32eef2fba6ea443c1035253ef7e697ec7f9ed9cdfbbb69077b2863a1` |
| `items/belt-ce92ca4df9d2.txt` | `contract-fixtures/poe2/items/belt-ce92ca4df9d2.txt` | `fe59b35ee01beb94fa15e02ec0cb1ebb6fdbc195fb1eb851856ef9923fd52289` |
| `items/belt-e3a0b3d34744.txt` | `contract-fixtures/poe2/items/belt-e3a0b3d34744.txt` | `94ecb0980bd83553882f831a8cd2da90b5dd56adc1515036c3d9473c5a9b9095` |
| `items/belt-e73b7a4a9473.txt` | `contract-fixtures/poe2/items/belt-e73b7a4a9473.txt` | `8fd0e80c1cc4fe82bd42246c48c0e19e2f0ae3ef6ab342115910d6fd03e7ae14` |
| `items/belt-f10ac7961e6f.txt` | `contract-fixtures/poe2/items/belt-f10ac7961e6f.txt` | `5d51e78be65f8f83ea79bf0be1565695aadacb89a15768f0125b01f763648158` |
| `items/belt-f914dace5fca.txt` | `contract-fixtures/poe2/items/belt-f914dace5fca.txt` | `95fbd8d1acbe7f024637078590162ba41a86d1eadd9c5d0290b01c237c0f548e` |
| `items/body-armour-024b1220738b.txt` | `contract-fixtures/poe2/items/body-armour-024b1220738b.txt` | `8a6c14aa840b4d317d68f00c29ca6b5fcd616fd03f052639dc46faaa1350fdfa` |
| `items/body-armour-19df2b2619a4.txt` | `contract-fixtures/poe2/items/body-armour-19df2b2619a4.txt` | `8f2859ecb8f8f175d2d5c6e620312609f97b434b766dd4502020872495abd7fa` |
| `items/body-armour-24e86c0385df.txt` | `contract-fixtures/poe2/items/body-armour-24e86c0385df.txt` | `85d86b5d6ede5b1ef1932cd53493bd70e28c7ed6a61897ce43596ddb5296e63c` |
| `items/body-armour-32ea16be8068.txt` | `contract-fixtures/poe2/items/body-armour-32ea16be8068.txt` | `b0c1749ab8fc97909f688abd4015af4977b8b97087cc74839e15602f8c5b336d` |
| `items/body-armour-33a16da2f317.txt` | `contract-fixtures/poe2/items/body-armour-33a16da2f317.txt` | `305f30ce4e00e72aadc822228d38cc7f29c9e5bd18980bb508d2271bd5d41f87` |
| `items/body-armour-46457e88fd65.txt` | `contract-fixtures/poe2/items/body-armour-46457e88fd65.txt` | `b99977fffe8bb3f1305d5520732f0193649c9a5c3e40348fe7bbeaee9f3107f6` |
| `items/body-armour-5e3b5e9c791d.txt` | `contract-fixtures/poe2/items/body-armour-5e3b5e9c791d.txt` | `6322eb6ce7ce5821e9a1dc5dd4e106b620582361b9c53fd64c952d563eb7d1cb` |
| `items/body-armour-6b4658bab6a7.txt` | `contract-fixtures/poe2/items/body-armour-6b4658bab6a7.txt` | `398e018b23405e92bb4cef61b854e47211da91d76b449326eda95279d68018e2` |
| `items/body-armour-6d8f78143429.txt` | `contract-fixtures/poe2/items/body-armour-6d8f78143429.txt` | `fe81dafe85cf036aecc0e2a43531fa37a9758fb007281f17fb281d8001386751` |
| `items/body-armour-b24e23c996c0.txt` | `contract-fixtures/poe2/items/body-armour-b24e23c996c0.txt` | `a2ea6cd865057c0df2eff680d6e9860d2a9f22de64a64e9b9e176012381953a1` |
| `items/body-armour-b509dc31d88f.txt` | `contract-fixtures/poe2/items/body-armour-b509dc31d88f.txt` | `5dbcdb3eadc8bcda952c887bccd884109508513387b6ce5d7ffd56a243b8ebe4` |
| `items/body-armour-b56d35a88b2e.txt` | `contract-fixtures/poe2/items/body-armour-b56d35a88b2e.txt` | `f299c031a8dcdcbb6c48bafb24649db85571a52c684ee731964b5a6886c8cfa6` |
| `items/body-armour-c0bd26fdfb84.txt` | `contract-fixtures/poe2/items/body-armour-c0bd26fdfb84.txt` | `6485290173eaccf9d6a9c93747c060b940f2f64b000babb82a70a066dff036ef` |
| `items/body-armour-c64bdcab0956.txt` | `contract-fixtures/poe2/items/body-armour-c64bdcab0956.txt` | `f921b5368a6b5ca8049ab2eec9b74971f0f50e4fdb87e3b1f8c84384374ac492` |
| `items/body-armour-cf63822d7448.txt` | `contract-fixtures/poe2/items/body-armour-cf63822d7448.txt` | `a09fd3415b2eeee7e1ea8f52d277e13c511e81da72cf22b4d071a4b94302f669` |
| `items/body-armour-d03f6dfe9e7b.txt` | `contract-fixtures/poe2/items/body-armour-d03f6dfe9e7b.txt` | `2803674ea9ca47c42304807b4b03c8efbcc5f7580bc0630fdee9b8768e028ac9` |
| `items/body-armour-d38e6c52ddbd.txt` | `contract-fixtures/poe2/items/body-armour-d38e6c52ddbd.txt` | `1b366ec3d27a729d2c537cfcd02e7ef89b98eafc90178b58310a86923ee6754c` |
| `items/body-armour-dda2f0163182.txt` | `contract-fixtures/poe2/items/body-armour-dda2f0163182.txt` | `6f128129dfb77bf92a3b32b17159ff32ae6a03f2343974c8288a659bc47f337c` |
| `items/body-armour-fcab5f4dec1f.txt` | `contract-fixtures/poe2/items/body-armour-fcab5f4dec1f.txt` | `b19266f828505007915386d5f0d06bb9e056ea348388848bf965bbecb200be05` |
| `items/boots-15f95056a48a.txt` | `contract-fixtures/poe2/items/boots-15f95056a48a.txt` | `f844abebf8ac3194833afb74fd5d08b060497f9f93e6962f8c42ea6f5eab73db` |
| `items/boots-19f135d314e2.txt` | `contract-fixtures/poe2/items/boots-19f135d314e2.txt` | `422ba8ba1ec9c7b61e1b21f884bba71e32f68df4802b92b2f8fe1e9caa8f2e5e` |
| `items/boots-19f6cb31a057.txt` | `contract-fixtures/poe2/items/boots-19f6cb31a057.txt` | `b38606a1e04c278621806c5bef4ddc046ba63a330d75a0ae87286734ea585e86` |
| `items/boots-19fc691e66ae.txt` | `contract-fixtures/poe2/items/boots-19fc691e66ae.txt` | `9cb69ffab099261c9fdd46bfa5089007cfc7fbe031a9f89e8a8e0bf6332c31e1` |
| `items/boots-1b6c9c4a0d75.txt` | `contract-fixtures/poe2/items/boots-1b6c9c4a0d75.txt` | `53a823f60c799fc56f60e2e7bb6d3aff41a707f2acbad2d6852a10fb4f9aa611` |
| `items/boots-58af35007360.txt` | `contract-fixtures/poe2/items/boots-58af35007360.txt` | `b73baa33effabea932e871599d11fffebfadd30935d2bbfc212d25f2b7fb6a44` |
| `items/boots-78b46d7801d4.txt` | `contract-fixtures/poe2/items/boots-78b46d7801d4.txt` | `4b305883566f360105e1fde1239d17ca2dea658a3f55dce13828c0c30ebbe470` |
| `items/boots-82c53ececc39.txt` | `contract-fixtures/poe2/items/boots-82c53ececc39.txt` | `d5011b519ab311b1c3f80e3d308eb9e9365755d0d86954f6a592972d5522dbb1` |
| `items/boots-8e74c7bc9325.txt` | `contract-fixtures/poe2/items/boots-8e74c7bc9325.txt` | `af3772b0be74a25085274e261fbce54981ec79ce712783db04846d040f0cf14c` |
| `items/boots-9ac512ca6762.txt` | `contract-fixtures/poe2/items/boots-9ac512ca6762.txt` | `a4f49685f112a42e947e10eac8b6c15c82af0be4bad3a2024ebb09c14b9cd60e` |
| `items/boots-9c5e26574e5d.txt` | `contract-fixtures/poe2/items/boots-9c5e26574e5d.txt` | `6160793ee9e6065b3021def55c6e23cbdd2019dd85e65f23d1a96ea3a57b2707` |
| `items/boots-b1621ab97ec7.txt` | `contract-fixtures/poe2/items/boots-b1621ab97ec7.txt` | `4d3dc6e98a4ec4ebf71fe9d630729921977edbcfe63b399047e39d020db0cf67` |
| `items/boots-b2d1969ecd8b.txt` | `contract-fixtures/poe2/items/boots-b2d1969ecd8b.txt` | `5e1e025769e0597db2154a2a9dfea1688e58df0820329d9e2e993afd05363104` |
| `items/boots-b465f9adedb4.txt` | `contract-fixtures/poe2/items/boots-b465f9adedb4.txt` | `c8dcea25972ba00e961abc9225b42093a3af309cd52b3679d92a8db00630390b` |
| `items/boots-b4c85f25d064.txt` | `contract-fixtures/poe2/items/boots-b4c85f25d064.txt` | `057b809b9ab2d3d05f9e9e5a8ecd5e916d172669779514977f5ecb834d19aead` |
| `items/boots-b58719d749a5.txt` | `contract-fixtures/poe2/items/boots-b58719d749a5.txt` | `6364ccb6ab0c0ed8f15c5c75bee76a12237d0798cea040365392d0ee640c6bcd` |
| `items/boots-bec9eb7af0d5.txt` | `contract-fixtures/poe2/items/boots-bec9eb7af0d5.txt` | `74ca403b0b4ed09a0ffd4a4cf6f113b965e8513ce1cac27915533225ac4ec86a` |
| `items/boots-c83073bdb63b.txt` | `contract-fixtures/poe2/items/boots-c83073bdb63b.txt` | `0c1fae0d0b7d7028a115d9a57e282d62f09c7bfaff9ce80936536a4c17d85ca1` |
| `items/boots-e9f515f1acde.txt` | `contract-fixtures/poe2/items/boots-e9f515f1acde.txt` | `e468423588deb4f2ad22b4ca9047e0d87a57135c8f07b9f31434c400d1e6eb7f` |
| `items/boots-f86eb1590a23.txt` | `contract-fixtures/poe2/items/boots-f86eb1590a23.txt` | `a2b5fdd928dd131905d579638efdb2a1ac459c8fd9303bad97e1df26c7589a62` |
| `items/boots-fc9e3f1fb8cb.txt` | `contract-fixtures/poe2/items/boots-fc9e3f1fb8cb.txt` | `94e319d40de5f9fdc4ab2f2a87fe666c133c9038f78d283eb786fccb29db69c8` |
| `items/gloves-07b82442013f.txt` | `contract-fixtures/poe2/items/gloves-07b82442013f.txt` | `28fb693b341fb8b50e085d12e2071fff65662fcfec15d2bc9ba7e81590cb9a18` |
| `items/gloves-10b4c85099ba.txt` | `contract-fixtures/poe2/items/gloves-10b4c85099ba.txt` | `c4dc1a86c2c5db8a52c698659836473d764b8551f10cff74d1aa79c09ac5f72e` |
| `items/gloves-1eb558d998b2.txt` | `contract-fixtures/poe2/items/gloves-1eb558d998b2.txt` | `e6020e6d454864eaa71ea11b20722475b6f23a89ae63f46e4ae472a9e490b9a4` |
| `items/gloves-3bd5307f9815.txt` | `contract-fixtures/poe2/items/gloves-3bd5307f9815.txt` | `83a36fad74b9c7957ad5262498012239889f57e13ae3bc5dc45feeba476a4489` |
| `items/gloves-479f1fc9fdcf.txt` | `contract-fixtures/poe2/items/gloves-479f1fc9fdcf.txt` | `05aa3be1bb7e9ae16e5eedc79b43a0646234f962c8f0735b11d9d4a0ba278414` |
| `items/gloves-48f9282770cf.txt` | `contract-fixtures/poe2/items/gloves-48f9282770cf.txt` | `cfa0f4ed226083bdbb6c04c0c8cb2d1825c36a7aff25ac621d5939209701354d` |
| `items/gloves-497b841089a5.txt` | `contract-fixtures/poe2/items/gloves-497b841089a5.txt` | `baf276e45816afa5e3e8951cf53ed20364924763edde26ec47d92fb3dcaa81f8` |
| `items/gloves-628c6026e93c.txt` | `contract-fixtures/poe2/items/gloves-628c6026e93c.txt` | `d364ddf68bac4bb6b28315188a5fc94f50b95c7abd2de0f1a81314f028788ec7` |
| `items/gloves-6665c8990d22.txt` | `contract-fixtures/poe2/items/gloves-6665c8990d22.txt` | `a54ba7534971c7de27ec3712fc057ac8180adebec52c83a492483429aa3c058a` |
| `items/gloves-6991c9e9f235.txt` | `contract-fixtures/poe2/items/gloves-6991c9e9f235.txt` | `bcf0f841cd66a231a232214ce7574f58d13f6a4371dfb713d9fbd7d81dd2a569` |
| `items/gloves-747722df2965.txt` | `contract-fixtures/poe2/items/gloves-747722df2965.txt` | `7e06f9cbc7194a87fbe6e4e4d1c33711f81f26e421f5ace8a06a0aad92f7f835` |
| `items/gloves-7d6ebb8ecaf4.txt` | `contract-fixtures/poe2/items/gloves-7d6ebb8ecaf4.txt` | `7301e128bfed5387867db46d022c2f55a2112335ac39b183baf4e1a20977bd93` |
| `items/gloves-91cdbcd44066.txt` | `contract-fixtures/poe2/items/gloves-91cdbcd44066.txt` | `1a1f22179d769ddec64ad6dc49c1a3d937d008e8c734d17149e8c5e85bdb1403` |
| `items/gloves-96124d2b336e.txt` | `contract-fixtures/poe2/items/gloves-96124d2b336e.txt` | `4a283661e65b49f0f00fcd7121a920f70e6899795ec7cc0fdc7e3cdf2d14d992` |
| `items/gloves-99221a276d9a.txt` | `contract-fixtures/poe2/items/gloves-99221a276d9a.txt` | `dbb907b328d42c66810fdcde06168713d1ff7aa1794ec75e6f8d3826ceb84d1d` |
| `items/gloves-9bc020852a2b.txt` | `contract-fixtures/poe2/items/gloves-9bc020852a2b.txt` | `4e4931dd22829416da0c99a1a7c8ec085074cfe334f180c96babe18fde5fc021` |
| `items/gloves-a0196e843faf.txt` | `contract-fixtures/poe2/items/gloves-a0196e843faf.txt` | `132dcfb5fa814c72b41bec8335e7d48636a9d9fce7ed548b2a1523d595600892` |
| `items/gloves-ad72e4d5cfd7.txt` | `contract-fixtures/poe2/items/gloves-ad72e4d5cfd7.txt` | `991d5d8bc54408f03963b551e58ed25eaeabb9031bf370ba331292c8bf187854` |
| `items/gloves-ef2d3ac3bba6.txt` | `contract-fixtures/poe2/items/gloves-ef2d3ac3bba6.txt` | `8157c86ad16d3515d41145bfd064338411723df364d1d46430a39092888d744f` |
| `items/gloves-f24c7151e414.txt` | `contract-fixtures/poe2/items/gloves-f24c7151e414.txt` | `4303d17d4244e945424b847a211a4ab25efb407d803c962e6204ab5e42e0c3bd` |
| `items/gloves-fa4681ba1864.txt` | `contract-fixtures/poe2/items/gloves-fa4681ba1864.txt` | `e252c1bc671af5b21849d7a4d6b8707b8cfb567bd30624c694d4287b36d971c3` |
| `items/gloves-fd574789f296.txt` | `contract-fixtures/poe2/items/gloves-fd574789f296.txt` | `9b203a33cb14007a660505d73374452d92c1b51903538ae1cbe9758e37a9aadc` |
| `items/helmet-046d240b6e27.txt` | `contract-fixtures/poe2/items/helmet-046d240b6e27.txt` | `e20dca1d4ef9df8b8033224854c5e5b75d1a4ae61c62148e11cc717a5f7bd862` |
| `items/helmet-06421fd54dca.txt` | `contract-fixtures/poe2/items/helmet-06421fd54dca.txt` | `0c9b0dee11e9704a2c637eb58e7ab4982a870b2ed26944817f8d06df7b125cb3` |
| `items/helmet-10df2596ffd0.txt` | `contract-fixtures/poe2/items/helmet-10df2596ffd0.txt` | `7591e619ecc783908f25ad5b4d50eab28fe00f8db450cc48476eec7c8afe65a5` |
| `items/helmet-114ed54b199c.txt` | `contract-fixtures/poe2/items/helmet-114ed54b199c.txt` | `9a0b2b17f78ea80373b1ce2cc8ef5b9bd63847f0a1fce024dcd214261ed584c1` |
| `items/helmet-15c1454151a5.txt` | `contract-fixtures/poe2/items/helmet-15c1454151a5.txt` | `658ab9a3978b9752786f982fe4f5d89ad6f6994bc0c782005824d567c2e484b5` |
| `items/helmet-1b1f0140a9eb.txt` | `contract-fixtures/poe2/items/helmet-1b1f0140a9eb.txt` | `eb2908b0cd7f88d8f58672f68001afb9cf7ee8953f985c8bf2d40ff91f4c509b` |
| `items/helmet-2300732c0c58.txt` | `contract-fixtures/poe2/items/helmet-2300732c0c58.txt` | `8960b3f8469bd07e60818ab1cc9e8a866cd9de347bda498b706d5c036a835091` |
| `items/helmet-2bafbeb85d51.txt` | `contract-fixtures/poe2/items/helmet-2bafbeb85d51.txt` | `e1a303c414ae807b7d731f057370ac44ff133319a3268a0239c021e10dc92bbe` |
| `items/helmet-306d803486b6.txt` | `contract-fixtures/poe2/items/helmet-306d803486b6.txt` | `2ebba22ade97febadc7d75e408ff1f7abb1eb7f98b4efe7ebd14b39a410a9b81` |
| `items/helmet-3f1d460e3681.txt` | `contract-fixtures/poe2/items/helmet-3f1d460e3681.txt` | `e932f83fa9831bd8e21277be5985eb308cbce22cbe077e5a542f7454757a3aad` |
| `items/helmet-40ca52dc0480.txt` | `contract-fixtures/poe2/items/helmet-40ca52dc0480.txt` | `ad85ccd81b1cee56e0bf299767377be5032eed71fa106f87e8a1bf36fb722218` |
| `items/helmet-4e4c1f3f20bf.txt` | `contract-fixtures/poe2/items/helmet-4e4c1f3f20bf.txt` | `ebcb7f560531e8b4d42e603de9df98cf9c4302adabf3614124ec7abbcce8ea5b` |
| `items/helmet-4fec7307df3f.txt` | `contract-fixtures/poe2/items/helmet-4fec7307df3f.txt` | `e7846e74a5fc3bbbceb4370e397265820734b4e188fe4a4a5051fcf47dec5c32` |
| `items/helmet-65ec9e3d9c64.txt` | `contract-fixtures/poe2/items/helmet-65ec9e3d9c64.txt` | `3b50815697a15defaf39f3298a1fe2e6a6a080f9d2f29ed0feaff2fbe5781e57` |
| `items/helmet-6ba933ac8a7b.txt` | `contract-fixtures/poe2/items/helmet-6ba933ac8a7b.txt` | `f47f1c91f10b8c17ae79dd6a865c72ddd790fcff521d540d9860ef240186c586` |
| `items/helmet-75f66e4c4f6a.txt` | `contract-fixtures/poe2/items/helmet-75f66e4c4f6a.txt` | `b07929040f84f6e5bc1990164d67fa2bf1cb38abeead2b7fd38f0fcc3156f3b6` |
| `items/helmet-7849207d0519.txt` | `contract-fixtures/poe2/items/helmet-7849207d0519.txt` | `4319d65077796ef15fcfa5741e1637ce6b36b8e540b2d3a61b0d0662c3aed520` |
| `items/helmet-7ee517477828.txt` | `contract-fixtures/poe2/items/helmet-7ee517477828.txt` | `c32a04cd4aecc32b03eaf5d4cc8f53a9a6e401eddcbb2c999e9d6b3ce9c88090` |
| `items/helmet-8c00e9100dfb.txt` | `contract-fixtures/poe2/items/helmet-8c00e9100dfb.txt` | `4c7d579c83e5427329a41d341fcf75bab50986db905efdc3de705f15ef83ebb3` |
| `items/helmet-920694708ae2.txt` | `contract-fixtures/poe2/items/helmet-920694708ae2.txt` | `96dfb463d2a1bfa6474bd6133d21e1390c83cbc05bb43e8f9232fad14ae487e1` |
| `items/helmet-9f04f48c0a78.txt` | `contract-fixtures/poe2/items/helmet-9f04f48c0a78.txt` | `fc9ba7ba4471b04456235445f61ce3ef1ce5e1ed3157f83d473d25c7520e1139` |
| `items/helmet-9fd9d4f2f447.txt` | `contract-fixtures/poe2/items/helmet-9fd9d4f2f447.txt` | `de98aab4b82d59629ca35b5ffa60be6ab1affccf11c2585edb144f23ddf62bb0` |
| `items/helmet-a098ca022dc1.txt` | `contract-fixtures/poe2/items/helmet-a098ca022dc1.txt` | `06fb0edc2e686ed2b4b1298db82994bdc7c58b35222e60df9d813871ac8e6bc3` |
| `items/helmet-a7ee07c40420.txt` | `contract-fixtures/poe2/items/helmet-a7ee07c40420.txt` | `2d3589c8b264c3d21e80ebae0de421b0e3dbcc36a9ba0d04ab5a471169966f3d` |
| `items/helmet-a859c6b1ffc1.txt` | `contract-fixtures/poe2/items/helmet-a859c6b1ffc1.txt` | `09a82f7568fe6e0d5e80c353d86b8bd5ef6515915bacfd4fb1eb39755c482bcd` |
| `items/helmet-b326813a0088.txt` | `contract-fixtures/poe2/items/helmet-b326813a0088.txt` | `ee1570c22af5967a07d35d35aac7b81e61720b2f9f373d8af9f1036b1d6cded6` |
| `items/helmet-b650ea02843e.txt` | `contract-fixtures/poe2/items/helmet-b650ea02843e.txt` | `2fc6cb072185f7d4dfd2055894424e6d551c3441315eab7cc10e55d43915b6e4` |
| `items/helmet-b73308dc6190.txt` | `contract-fixtures/poe2/items/helmet-b73308dc6190.txt` | `f453d6eb110d9288fe8172a5d8b4d94d3de00a57e6f050a25981688570b8efc0` |
| `items/helmet-b77607a0f10a.txt` | `contract-fixtures/poe2/items/helmet-b77607a0f10a.txt` | `bb35a0224f89fa348fde1f0951ec51c0852c4a993085b72b058d2c6917052c33` |
| `items/helmet-cddf277f754c.txt` | `contract-fixtures/poe2/items/helmet-cddf277f754c.txt` | `949cddde2037f74922f773a7015e1732be4eb0121310111e5fc3ab6a1cee3191` |
| `items/helmet-d5a85fbc5c06.txt` | `contract-fixtures/poe2/items/helmet-d5a85fbc5c06.txt` | `d33653d5dd005bbae49f286e837d41cd059f850f680a46d749ca3a3f69c7305a` |
| `items/helmet-db9ed93c6368.txt` | `contract-fixtures/poe2/items/helmet-db9ed93c6368.txt` | `4582b7b649c8ab718705fadc95d1f1d204242eef184defa1d95017998c81b172` |
| `items/helmet-dc7d1554d6d7.txt` | `contract-fixtures/poe2/items/helmet-dc7d1554d6d7.txt` | `9f3a3e1c9090203e3bbcc888b63f1fe400e3c387a65bb63c507cf5be8e485cc2` |
| `items/helmet-dc8150ff5f2e.txt` | `contract-fixtures/poe2/items/helmet-dc8150ff5f2e.txt` | `4b613418abe0d212827c4538979ca730eaf9aafeaf8b0462dc110bde7d548aa8` |
| `items/helmet-e089aac680b0.txt` | `contract-fixtures/poe2/items/helmet-e089aac680b0.txt` | `cbacb7dbc7e04219e87e27c978270108a39767879926b3b8d877ae227574a3ce` |
| `items/helmet-ec0035efa548.txt` | `contract-fixtures/poe2/items/helmet-ec0035efa548.txt` | `f9a25af274d4099cb8505f948bc5606e6ceca20f6f7b1e7ac2ff8a8726a5609b` |
| `items/helmet-f3f624e4cd0c.txt` | `contract-fixtures/poe2/items/helmet-f3f624e4cd0c.txt` | `cbb2a9f1777887af30b38c6faa11200014e96b5bf5b1d659ebf0c4e1bd07ea57` |
| `items/jewel-000a3a49dae1.txt` | `contract-fixtures/poe2/items/jewel-000a3a49dae1.txt` | `8a297dc3110f53f60860abd33784eddecd0902dcc640877ebb7b5a9faeb7991b` |
| `items/jewel-062b35033965.txt` | `contract-fixtures/poe2/items/jewel-062b35033965.txt` | `035a74f15ecbb7f80cea6dc40980da06a461fba12f993e49bb9a27bf6e8eb58d` |
| `items/jewel-1b8ddb171bc2.txt` | `contract-fixtures/poe2/items/jewel-1b8ddb171bc2.txt` | `4f7c8b02b974cf3fbba07a1006c46ef242b531ce91e413256c9f37cc750f660f` |
| `items/jewel-2f182504c1a0.txt` | `contract-fixtures/poe2/items/jewel-2f182504c1a0.txt` | `ebc42303af47511c57c51bbdbd1f3a7f576518b9ce1765957c0bca2252affa99` |
| `items/jewel-2f749f6505cb.txt` | `contract-fixtures/poe2/items/jewel-2f749f6505cb.txt` | `ceb07468cb81c5b2c864305135f77b237bfa394db93838347b9d88d9dcc06638` |
| `items/jewel-67d4a128cdb8.txt` | `contract-fixtures/poe2/items/jewel-67d4a128cdb8.txt` | `42c4aa5166d699a1fabf325022d85997b2d16eda67f3e4912f4560cc591eea86` |
| `items/jewel-7de42739ee38.txt` | `contract-fixtures/poe2/items/jewel-7de42739ee38.txt` | `a82e3a66f0c5d6a975c178da43904945c2dc0a2010f1c3ac64bc6bc9a6c2463a` |
| `items/jewel-800559d21386.txt` | `contract-fixtures/poe2/items/jewel-800559d21386.txt` | `078729ed1e664046a174a0de6dcacee9ac7d041f35cc34a82c0659d79b0a846d` |
| `items/jewel-a64fb1cd34fb.txt` | `contract-fixtures/poe2/items/jewel-a64fb1cd34fb.txt` | `8654c852599a7519bf7519264552b90dcd882787faff64eae5de4622a7392288` |
| `items/jewel-a9b0318e5b57.txt` | `contract-fixtures/poe2/items/jewel-a9b0318e5b57.txt` | `4e7319ac4fafa0a3667864357c1f1d8a94cb7eeb9e49192612b3435d64f05cc5` |
| `items/jewel-b11d032a3aa9.txt` | `contract-fixtures/poe2/items/jewel-b11d032a3aa9.txt` | `06b8ed6cfcd916a1758c69eb8efebf59b09e662708d62b0b98f535ad9b297703` |
| `items/jewel-b4bd5678ef9c.txt` | `contract-fixtures/poe2/items/jewel-b4bd5678ef9c.txt` | `97ca37b670c76801be4209470e192003737f4655a54237b70aedbee642294e8c` |
| `items/jewel-bcf24c8828e6.txt` | `contract-fixtures/poe2/items/jewel-bcf24c8828e6.txt` | `2454db683ce686c527a38d2da6ac1b9b6dfbdf6711fe993c458a82759302f469` |
| `items/jewel-bdfab23f1b44.txt` | `contract-fixtures/poe2/items/jewel-bdfab23f1b44.txt` | `b38c7717a5047b867420869ba94470239b82ef3a1623335649158e11757b18a9` |
| `items/jewel-dcfec62c198c.txt` | `contract-fixtures/poe2/items/jewel-dcfec62c198c.txt` | `57a3b4c5fb6e76af4f20ac2947fad8e774e3ed92ce9c4ee1fce385644aab4960` |
| `items/jewel-e5e37c09733b.txt` | `contract-fixtures/poe2/items/jewel-e5e37c09733b.txt` | `15bef8528b6ccacaccad3f464b959d50858feccb3c1396ed98c5ed2a7dc0fabd` |
| `items/jewel-e79545e8e183.txt` | `contract-fixtures/poe2/items/jewel-e79545e8e183.txt` | `6767db102254c03341f090c8f485c8f0da3d83981b79da646fed9e8fa5ec82f5` |
| `items/jewel-fd31041c8bcb.txt` | `contract-fixtures/poe2/items/jewel-fd31041c8bcb.txt` | `7b6c974138fab735eeccb093230bf649a8fbe0d2f5736884e5cc18fe49e7b462` |
| `items/ring-02ce66a28a99.txt` | `contract-fixtures/poe2/items/ring-02ce66a28a99.txt` | `4c271d0533d0e5bc595b55b0b600c0402fca2a189ed1ecef3ff211984ed00981` |
| `items/ring-09c4d8bda525.txt` | `contract-fixtures/poe2/items/ring-09c4d8bda525.txt` | `5ec191baf717a99510eebb60bd8d52e8a03344aa112061ab0e6cd2067ed7d7d3` |
| `items/ring-12101201b44d.txt` | `contract-fixtures/poe2/items/ring-12101201b44d.txt` | `fcc5f725711a831170b5ff25073d82220aaf3501234459a019c6c68ed6e5f4bc` |
| `items/ring-1555dbd4c493.txt` | `contract-fixtures/poe2/items/ring-1555dbd4c493.txt` | `c985c88c08c1de15424d59188151d7d593f8e9337bbd8127569df1be1bb688f2` |
| `items/ring-1f13ce9c3de0.txt` | `contract-fixtures/poe2/items/ring-1f13ce9c3de0.txt` | `2e4e0b2be51c43e9e4d6ed576b1972069bf65da00e1a4be3662a5903497aab24` |
| `items/ring-2d2a0bd92441.txt` | `contract-fixtures/poe2/items/ring-2d2a0bd92441.txt` | `8e5ca194c46859b245898b4274ee627f973b7b43ae99944d46d756e3f3df1ec4` |
| `items/ring-3365bfa0e5e7.txt` | `contract-fixtures/poe2/items/ring-3365bfa0e5e7.txt` | `5256732bd48bf32c2f62663930c3a5563f35dae88151b7be7048a23319a17043` |
| `items/ring-352916f375b8.txt` | `contract-fixtures/poe2/items/ring-352916f375b8.txt` | `3290f3e3ea72c52c54f8b56b6821ec2b6d9566b585515ac89af558fcd1af4197` |
| `items/ring-45ca860f5a9a.txt` | `contract-fixtures/poe2/items/ring-45ca860f5a9a.txt` | `18a58722b4f51d863e55877a6743fa3fc184f87bdc4cb0ce11d609622c02e699` |
| `items/ring-494e24d91497.txt` | `contract-fixtures/poe2/items/ring-494e24d91497.txt` | `4a849e02aa4667f7dfeef2b0af826abf7e3e56821a936ade86f777a193105528` |
| `items/ring-4bffa8226fd9.txt` | `contract-fixtures/poe2/items/ring-4bffa8226fd9.txt` | `f95250f7c1d4f6e6f0c6e910c618478a5e43232b015d0a4eff2934c2da40b49a` |
| `items/ring-4c4ca5515e47.txt` | `contract-fixtures/poe2/items/ring-4c4ca5515e47.txt` | `de38a07b11f5952d228bc5c22bc70c3e9b855f4becc4c67e90b7a44af00560c9` |
| `items/ring-64899581ce01.txt` | `contract-fixtures/poe2/items/ring-64899581ce01.txt` | `ae2552a0a47c66042b57697fa8716ae781c8bc614ad1f24924981a0acee0e8fc` |
| `items/ring-69400a7cb1ac.txt` | `contract-fixtures/poe2/items/ring-69400a7cb1ac.txt` | `162b0f364613aa2383202dd75bc35ec8e5af6b4dc259dd7ae85e76359129ca4a` |
| `items/ring-72b39432bc65.txt` | `contract-fixtures/poe2/items/ring-72b39432bc65.txt` | `774a3a2ebf1a15095708e97cd0be9238769def1bbbac3c74179e3fe2e51e5ec9` |
| `items/ring-85cb865c1024.txt` | `contract-fixtures/poe2/items/ring-85cb865c1024.txt` | `0fd99cc60af06dc35139ea39d3abfd9d9c6b8c3bebeb254df5a496cecdf7b0be` |
| `items/ring-a0d328939ef5.txt` | `contract-fixtures/poe2/items/ring-a0d328939ef5.txt` | `ee424d9dac7043814c6d65d296de9de966c5872423eb6c5f2043830f637f6891` |
| `items/ring-aa558c5196bf.txt` | `contract-fixtures/poe2/items/ring-aa558c5196bf.txt` | `163d19d0517b585a1e59dfff78f9d542f7ef9fb7ba97ab53b719b12a10e94af9` |
| `items/ring-ad951c07aff5.txt` | `contract-fixtures/poe2/items/ring-ad951c07aff5.txt` | `e9007a6cb13a4132ee7ba322cfe09e2783ab9b79ed7ac08a60da1992f1f07063` |
| `items/ring-b2849c6d4716.txt` | `contract-fixtures/poe2/items/ring-b2849c6d4716.txt` | `7b2e3ae20d5c6067c8f81484d768c628583ebe554235431232d164e8edcdde25` |
| `items/ring-b70390a7f93b.txt` | `contract-fixtures/poe2/items/ring-b70390a7f93b.txt` | `81d63bd30549980bc5c0e89dd181566608c2231ad70d885e1773e4fecbff25dd` |
| `items/ring-c827544655db.txt` | `contract-fixtures/poe2/items/ring-c827544655db.txt` | `1b71f80a0bb1fff4804885bbed498eed99a0709b7eb75776f748f5bed136d343` |
| `items/ring-d2e7e0a76e4c.txt` | `contract-fixtures/poe2/items/ring-d2e7e0a76e4c.txt` | `1e7f5848ba7ff4fde72e014f8815bf6b113d43b9e923e28be2b13f3aba95e7ca` |
| `items/ring-d374f46f9bdb.txt` | `contract-fixtures/poe2/items/ring-d374f46f9bdb.txt` | `36542cf0033360eac3f19b9dfbd2c4a1014170e62187652b4a341623ffc96e22` |
| `items/ring-d3b04afd8bf8.txt` | `contract-fixtures/poe2/items/ring-d3b04afd8bf8.txt` | `7d6e682bbad6fac33c9304c0416e4216b59c2a5f62e29571c747ac2e7b9029d5` |
| `items/ring-df6bd320b997.txt` | `contract-fixtures/poe2/items/ring-df6bd320b997.txt` | `5114b43777d221a4513f145e6148798688f62a0ecd69c5ad008adeb199a03809` |
| `items/ring-e05bb9c606a3.txt` | `contract-fixtures/poe2/items/ring-e05bb9c606a3.txt` | `9dedecf4c6e577e615bd3dfed08b3009e30f3bd6d2574d0c6c56001952d7547b` |
| `items/ring-ee47bbad23fa.txt` | `contract-fixtures/poe2/items/ring-ee47bbad23fa.txt` | `a9f89383ea11225aeadb4652ec8d1cc2c1217153729df35a422ec291f32eb06d` |
| `items/sources.json` | `contract-fixtures/poe2/items/sources.json` | `7235c3e7355383b926a3bcbdb6686a160a0a011f55fef92e738e8a05889a9aa8` |
| `items/spec-body-armour-high-value.txt` | `contract-fixtures/poe2/items/spec-body-armour-high-value.txt` | `dcca066b1f98002f171e89544854e4d4d9c555ac83f65ffe7c74904fb7750b7b` |
| `items/spec-bow-fractured.txt` | `contract-fixtures/poe2/items/spec-bow-fractured.txt` | `e969c4b522e98beaecd0a91db60b1c2a53b1b342ce72932f65b0d81ee569a260` |
| `items/spec-bow-rare-item.txt` | `contract-fixtures/poe2/items/spec-bow-rare-item.txt` | `d104507110875637960714e68f70062c6d716fb1aa010acbfe3510bd85a00cc3` |
| `items/spec-bow-three-augments.txt` | `contract-fixtures/poe2/items/spec-bow-three-augments.txt` | `41123f20b5f8c27baac5bf1883acbb4c8a380f791421d67ff9c3b58e175d2015` |
| `items/spec-crossbow-all-modifier-types.txt` | `contract-fixtures/poe2/items/spec-crossbow-all-modifier-types.txt` | `f781ea97fbaa4892f6dfddc6be91dec08ed5bd7c8e929ec27e871d650c545d61` |
| `items/spec-crossbow-high-damage.txt` | `contract-fixtures/poe2/items/spec-crossbow-high-damage.txt` | `2d6fc31c4637ba5afffc12d9ab9f0ddab89bec8cd9425c30346388bfc75c190c` |
| `items/spec-game-magic-charm.txt` | `contract-fixtures/poe2/items/spec-game-magic-charm.txt` | `19acaceaa8f6253e165c466741cd4140f9eff8464639ed490688eb2e6723720e` |
| `items/spec-game-magic-relic.txt` | `contract-fixtures/poe2/items/spec-game-magic-relic.txt` | `0c0ec0af6d886fc16924fe6265d9e99d8f8c6606212604dbae9e2cecb8c3941c` |
| `items/spec-game-unique-quiver.txt` | `contract-fixtures/poe2/items/spec-game-unique-quiver.txt` | `3298eedb06cb3ef1621ffc6f149e658d3bde1d4c3a0d27316444475d92a3a677` |
| `items/spec-hand-buckler-evasion.txt` | `contract-fixtures/poe2/items/spec-hand-buckler-evasion.txt` | `d66cbbb901f40da831caa059c9e7178f5d8dad60485ae7fac2fba7a2fb012ae5` |
| `items/spec-hand-focus-energy-shield.txt` | `contract-fixtures/poe2/items/spec-hand-focus-energy-shield.txt` | `0a50574297bcabab0a3d27cabf26a9749c1608c0f2731a37627805366da791c8` |
| `items/spec-hand-magic-charm-quality-23.txt` | `contract-fixtures/poe2/items/spec-hand-magic-charm-quality-23.txt` | `f1f684b20675f6904a805d89c8abbdf636385a80ef2f5c77968ca766f9760d2f` |
| `items/spec-hand-magic-flask-enchant.txt` | `contract-fixtures/poe2/items/spec-hand-magic-flask-enchant.txt` | `d3416d6319bd72d728a5697686f7fbe2373f47cf081b997ad840c76ec458c342` |
| `items/spec-hand-magic-jewel-help.txt` | `contract-fixtures/poe2/items/spec-hand-magic-jewel-help.txt` | `df26fe4bf572c216de48a8b342ab0995b34ae56307fecf2189a81674c5805552` |
| `items/spec-hand-magic-jewel.txt` | `contract-fixtures/poe2/items/spec-hand-magic-jewel.txt` | `dc72594e43a457490c09c5ee63c69b3f68b555dd26109078c0dc8f5acb60e7c0` |
| `items/spec-hand-magic-life-flask.txt` | `contract-fixtures/poe2/items/spec-hand-magic-life-flask.txt` | `4c3ede95528613dffd75642a767146358a206f118d342fce489ebdcac5230de4` |
| `items/spec-hand-magic-mana-flask.txt` | `contract-fixtures/poe2/items/spec-hand-magic-mana-flask.txt` | `09caedac8199fa2bc0ea5dc4ae364e9ed4b4e545ca76a1411d3820a2ed6ccfbe` |
| `items/spec-hand-magic-quiver.txt` | `contract-fixtures/poe2/items/spec-hand-magic-quiver.txt` | `76a247e09c4be208118770bb73199c8aba7e844391fd298c044454c1d0c937e6` |
| `items/spec-hand-magic-ring-corrupted.txt` | `contract-fixtures/poe2/items/spec-hand-magic-ring-corrupted.txt` | `775993c68606c1b8604c8c67c9fb61eb7f58e54d2666ed44c4585f894012d61e` |
| `items/spec-hand-magic-ring.txt` | `contract-fixtures/poe2/items/spec-hand-magic-ring.txt` | `fac274ef5c2a01de0260ebea8fcb6a1b05f8940aff32a38e2e5012793bebfdc3` |
| `items/spec-hand-magic-shield.txt` | `contract-fixtures/poe2/items/spec-hand-magic-shield.txt` | `e75cebd247be20f68a08d377d76cd6febee7b5300a4196c5dab2dd7d5cb80f78` |
| `items/spec-hand-magic-tablet.txt` | `contract-fixtures/poe2/items/spec-hand-magic-tablet.txt` | `224fd21c421fbf75fae3da3827c478f6edad4fadd380f25e4c67fe99c0c84b6b` |
| `items/spec-hand-magic-waystone.txt` | `contract-fixtures/poe2/items/spec-hand-magic-waystone.txt` | `8f6ea84939bb45153443ce179bac2d0f78bf7a7509a90bdeaa3dbc8e75efed91` |
| `items/spec-hand-normal-body-armour.txt` | `contract-fixtures/poe2/items/spec-hand-normal-body-armour.txt` | `e075e69e4ce0bdb4ff3c492f6aeb4b99b34b11ae0c2d10e33fd3f2f5999a9689` |
| `items/spec-hand-normal-bow.txt` | `contract-fixtures/poe2/items/spec-hand-normal-bow.txt` | `18db21b298e948e967e07c3e9b33a27f9df25a0c4b4e29c50002e8804e413c7c` |
| `items/spec-hand-normal-ring.txt` | `contract-fixtures/poe2/items/spec-hand-normal-ring.txt` | `584b4f966f9728ac555ff696a3d5b29a2c4da955bb6030dc8f79f6559c830d66` |
| `items/spec-hand-one-hand-mace-lightning.txt` | `contract-fixtures/poe2/items/spec-hand-one-hand-mace-lightning.txt` | `5a765c303ec40e7c48f03eb2714d4f89ccbb26be4cc216eb70e38f79d5036cda` |
| `items/spec-hand-quarterstaff-physical.txt` | `contract-fixtures/poe2/items/spec-hand-quarterstaff-physical.txt` | `3bb2a3794e4b4a88fad5140f3f0ea834272e2ce5f95f7fb3f086c2117c23035c` |
| `items/spec-hand-rare-jewel-help.txt` | `contract-fixtures/poe2/items/spec-hand-rare-jewel-help.txt` | `0581c6c74186e82ae8aa998a29b9271f483cd9d7a4d895745596360555272cab` |
| `items/spec-hand-rare-quiver.txt` | `contract-fixtures/poe2/items/spec-hand-rare-quiver.txt` | `26bb1940c307284d59bb4cbcb9360f43b1deeb88f1678e268307ea0c0f1364fa` |
| `items/spec-hand-rare-tablet.txt` | `contract-fixtures/poe2/items/spec-hand-rare-tablet.txt` | `1b4105bcde6c17ac9d6c6b6ded33cc17a208a59fbd59d4e02212d2544c32063d` |
| `items/spec-hand-shield-hybrid-block.txt` | `contract-fixtures/poe2/items/spec-hand-shield-hybrid-block.txt` | `3bbca71bd0e823f6ac5f086ac1b0ffd76d669894747de00d272900b95bc3e09b` |
| `items/spec-hand-staff-item-level-84.txt` | `contract-fixtures/poe2/items/spec-hand-staff-item-level-84.txt` | `f0197ea27d88dc2a7da12a190e2b5604fe0473d3d6f04c597dc9fa4ae98fb297` |
| `items/spec-hand-staff-quality-section.txt` | `contract-fixtures/poe2/items/spec-hand-staff-quality-section.txt` | `012615ae9aca659662cd4e32d3017084d7a2bc952bb130ba18b15cdd0d3a7c15` |
| `items/spec-hand-talisman.txt` | `contract-fixtures/poe2/items/spec-hand-talisman.txt` | `d7fc292e734b5cd325a085839a82b2e07eb17f1bb6edf8d0adb3b07497768cda` |
| `items/spec-hand-two-hand-mace-corrupted-sockets.txt` | `contract-fixtures/poe2/items/spec-hand-two-hand-mace-corrupted-sockets.txt` | `c8b17d524e9954be5c12dcfaddcd9f0acdd0806a1927be33aed099c47844daf8` |
| `items/spec-hand-two-hand-sword-corrupted-low-quality.txt` | `contract-fixtures/poe2/items/spec-hand-two-hand-sword-corrupted-low-quality.txt` | `e83398630097c8b345a51aa014d29641d4a8e90daa44a401e58fe894f634c26a` |
| `items/spec-hand-unique-belt-corrupted-note.txt` | `contract-fixtures/poe2/items/spec-hand-unique-belt-corrupted-note.txt` | `4450e2c87caa471490395e192b4ed2c811fe1afdeb586181316d93d1d14227fa` |
| `items/spec-hand-unique-belt.txt` | `contract-fixtures/poe2/items/spec-hand-unique-belt.txt` | `980f6774551ba5a05b446bb19cfd491796172dfa53b8d687d358a6c0675f8c46` |
| `items/spec-hand-unique-charm.txt` | `contract-fixtures/poe2/items/spec-hand-unique-charm.txt` | `a7fe3b1d9eaf98fdeb3e63d80acba31c5a185077646d02abe60c65fe2a285c3d` |
| `items/spec-hand-unique-flask-enchant.txt` | `contract-fixtures/poe2/items/spec-hand-unique-flask-enchant.txt` | `dc445542e502b014d2d1f05d335a9e577e975eb65fc417a6588389c65f986a6c` |
| `items/spec-hand-unique-flask.txt` | `contract-fixtures/poe2/items/spec-hand-unique-flask.txt` | `0dff88caf84778949288bb6c04551ccae4af7c68f7cd6db77631164f7cd403c2` |
| `items/spec-hand-unique-focus-rune.txt` | `contract-fixtures/poe2/items/spec-hand-unique-focus-rune.txt` | `fc44b8bfded7d3656894dee9035a9aed1215a7fa129b0d5a1ce57c1a9553dd1c` |
| `items/spec-hand-unique-jewel-help.txt` | `contract-fixtures/poe2/items/spec-hand-unique-jewel-help.txt` | `56457493e3036f2a5c2cec89b693ecf2af703c311839312df55b02acee994b54` |
| `items/spec-hand-unique-jewel-radius.txt` | `contract-fixtures/poe2/items/spec-hand-unique-jewel-radius.txt` | `6fafb0e399b87a5d6d2d74d3dccc04be0098bc4fee04afad619630b1154591d0` |
| `items/spec-hand-unique-relic.txt` | `contract-fixtures/poe2/items/spec-hand-unique-relic.txt` | `ad69186bfeff2417a329987e03a3f22c72d3a61acbf623b5a05cb280fa6a6af7` |
| `items/spec-hand-unique-runemastered-fixed.txt` | `contract-fixtures/poe2/items/spec-hand-unique-runemastered-fixed.txt` | `89454bf932d4765a637270d38202a395fb6b40e0ff9e427a63a02c66eb7d6ed5` |
| `items/spec-hand-unique-unknown.txt` | `contract-fixtures/poe2/items/spec-hand-unique-unknown.txt` | `78a2d070dc863edae88726dedba9b8d34cec42e3216f81a239ee25f89fb037ec` |
| `items/spec-magic-item.txt` | `contract-fixtures/poe2/items/spec-magic-item.txt` | `81518c0993d9b0a6a5b21e20157a4d6590241f5fd5c25d52c5ddcd905dac2e6a` |
| `items/spec-rare-map.txt` | `contract-fixtures/poe2/items/spec-rare-map.txt` | `d536edd706937486d7c7e7c64d51e881ba0acb4ff71c19bbaf4bf543f9560e5a` |
| `items/spec-sceptre-inc-spirit.txt` | `contract-fixtures/poe2/items/spec-sceptre-inc-spirit.txt` | `f89b696ab3054ee55841fb6d05a05997748239e5e493396a2c091511b4080f15` |
| `items/spec-unique-item.txt` | `contract-fixtures/poe2/items/spec-unique-item.txt` | `177e3c3a6c55e7d4e7f8b4e155a5adc389fd8b9fe808828fed675a0d3996550c` |
| `items/spec-wand-rare-item.txt` | `contract-fixtures/poe2/items/spec-wand-rare-item.txt` | `d5052da5d58ee597e83062fee8fb0c05b20a573486d569879d339917db765ddc` |
| `expected/amulet-048cf821451a.json` | `contract-fixtures/poe2/expected/amulet-048cf821451a.json` | `ec866958739d055621912737a4a50675ffbda081c294244529ce7866cc6b87b2` |
| `expected/amulet-0b85224a28be.json` | `contract-fixtures/poe2/expected/amulet-0b85224a28be.json` | `623a817ac86cb7b8c89d5f81e92c2cf600f18f1d633073b1d5935fa1767f4057` |
| `expected/amulet-17f0b0c5ed6e.json` | `contract-fixtures/poe2/expected/amulet-17f0b0c5ed6e.json` | `7960137a9ff5e149fe3b3890c980eb6e67e19234a943f06566bc44a72b607e97` |
| `expected/amulet-1985013948c1.json` | `contract-fixtures/poe2/expected/amulet-1985013948c1.json` | `dbf7c5697245b578584b161fe58c1388d9da4b444419c96c65c12bde7d4b0760` |
| `expected/amulet-24d59a0c9d87.json` | `contract-fixtures/poe2/expected/amulet-24d59a0c9d87.json` | `97a83523018307ebe515513b29538183096613292a3efb2460ab7b19e918afe0` |
| `expected/amulet-37450f583c87.json` | `contract-fixtures/poe2/expected/amulet-37450f583c87.json` | `74277196c47e0a1a055cb00c728513e57b670dfa1c316241d011061bfb803dfa` |
| `expected/amulet-3c621b2ac5b0.json` | `contract-fixtures/poe2/expected/amulet-3c621b2ac5b0.json` | `f63bc6ff32670e973f6fe656985af72f5a2eb9db782e408e79e52301f58524de` |
| `expected/amulet-4c460121b4b5.json` | `contract-fixtures/poe2/expected/amulet-4c460121b4b5.json` | `2677a888527384376978846ea886158ac244e71a40d7d649b946662a9a8ab634` |
| `expected/amulet-541c3ddee2bf.json` | `contract-fixtures/poe2/expected/amulet-541c3ddee2bf.json` | `27cae5106b3e66b8bb3e1c342eddc344e1c01a3b002336b79a970dc77a99a7e4` |
| `expected/amulet-66fe9de039cb.json` | `contract-fixtures/poe2/expected/amulet-66fe9de039cb.json` | `38729985f0990ec993feba789f31c3837e7cc0c34a1168a762e6fa54c338faba` |
| `expected/amulet-68e30986428e.json` | `contract-fixtures/poe2/expected/amulet-68e30986428e.json` | `b095ee3a7ccf0e916ae4a3308ba8d255ddca8bb96701c5185d58f8015b5510ec` |
| `expected/amulet-6b86f3a6673a.json` | `contract-fixtures/poe2/expected/amulet-6b86f3a6673a.json` | `70fbbed37a56503a4cba80413e3e463cfa8daf5b636bfe12732c2b84d6c9cab1` |
| `expected/amulet-6c1cb74e5b87.json` | `contract-fixtures/poe2/expected/amulet-6c1cb74e5b87.json` | `a594554d6fd438fb960e3ef7174f122db01fbe9b6318209034f2dbe7f5570298` |
| `expected/amulet-6d21ab35872c.json` | `contract-fixtures/poe2/expected/amulet-6d21ab35872c.json` | `27fb4f9de71ec8d6d6df667bf1eac352bf5bea53d47e98c7f68518bc0b7c6dc5` |
| `expected/amulet-76cecddc8101.json` | `contract-fixtures/poe2/expected/amulet-76cecddc8101.json` | `defbe0fc471772f4b4a9f5a37ea1bc1504d8ce997aa96f26f7197834f95bc8b1` |
| `expected/amulet-8255ae79e984.json` | `contract-fixtures/poe2/expected/amulet-8255ae79e984.json` | `1b38c508bf714d3ee1a2f1789abccb8cc29d1ffb3828abe244ec99ea5d802f8a` |
| `expected/amulet-8536b0f8cdb3.json` | `contract-fixtures/poe2/expected/amulet-8536b0f8cdb3.json` | `e6ecc8a245a37b0432f15ef38f709c5b828141bb379fb3cc55826136b23e27d3` |
| `expected/amulet-a2c309e5c04c.json` | `contract-fixtures/poe2/expected/amulet-a2c309e5c04c.json` | `48f0e799e5c49c4665eca6d893bbd27856c6f4c0c6a99f0fa8e9d653b547c2e5` |
| `expected/amulet-afb040f713e2.json` | `contract-fixtures/poe2/expected/amulet-afb040f713e2.json` | `6584ec2ae5ff54d4c52447ff6a764a38f52a26e00296f7d9a05a4a70762b79bd` |
| `expected/amulet-b1243ae7522d.json` | `contract-fixtures/poe2/expected/amulet-b1243ae7522d.json` | `d55fc4690eebb482246a59e8084ecc8c5b5f7886b26cd434127a7d1b0e202263` |
| `expected/amulet-c6459b3fec0f.json` | `contract-fixtures/poe2/expected/amulet-c6459b3fec0f.json` | `2276f77d65398b74c12a9019d1212f762dd0a1c53e291d76cbb5f5a87dcd5082` |
| `expected/amulet-c9288a09a7b4.json` | `contract-fixtures/poe2/expected/amulet-c9288a09a7b4.json` | `5b3bb6307af068d98ef7b99ea03f7f212be56550a121a94d7a197cd51840ced3` |
| `expected/amulet-d43dfb7ea8a4.json` | `contract-fixtures/poe2/expected/amulet-d43dfb7ea8a4.json` | `f460a63faff51d1b611b83a7ffdee3bb1d328507926a5df49eaf55b907108dca` |
| `expected/amulet-df65164956cd.json` | `contract-fixtures/poe2/expected/amulet-df65164956cd.json` | `548435252477cfbe6894af664757ac958828e3183613001da230cd3748a09bfd` |
| `expected/amulet-e6a829605f59.json` | `contract-fixtures/poe2/expected/amulet-e6a829605f59.json` | `9bc10d8dcdaa1a24f7aeab552026ff2c865fc0eda45b48e700e299f0504cff5d` |
| `expected/amulet-f95f026cd5e4.json` | `contract-fixtures/poe2/expected/amulet-f95f026cd5e4.json` | `e5a082288ecd690afb539e72d0281bd7219222de2f7b2810665646cb67dc0a06` |
| `expected/amulet-fa1bbb423753.json` | `contract-fixtures/poe2/expected/amulet-fa1bbb423753.json` | `bcea90aa144966273e7fe0fc289a363417c436b50fc7d1e95aff783ef5179758` |
| `expected/amulet-fe840816cb54.json` | `contract-fixtures/poe2/expected/amulet-fe840816cb54.json` | `16fbc253134d9985ea49236c2583192d0f262d4c373ca9cf6800350e1882551a` |
| `expected/amulet-ffc3389a72aa.json` | `contract-fixtures/poe2/expected/amulet-ffc3389a72aa.json` | `7910c7d761a069ae36e046ed83860d07c7d00867bfaefae21d3f62491515f519` |
| `expected/belt-043d3e626762.json` | `contract-fixtures/poe2/expected/belt-043d3e626762.json` | `995ff08d76f57e1eeb3c76a308753a6914b7fa5a7905a9f486063e4f0ce604c7` |
| `expected/belt-0c0861dcc444.json` | `contract-fixtures/poe2/expected/belt-0c0861dcc444.json` | `569330f37880285da84a4c480f8650b7e65b56049e5194161fbd01c529bf269b` |
| `expected/belt-193e3dc3a27d.json` | `contract-fixtures/poe2/expected/belt-193e3dc3a27d.json` | `ae6338976da3aff6421d5656b44d672f45796945307d1c01b491d2de57da957f` |
| `expected/belt-2364134201a2.json` | `contract-fixtures/poe2/expected/belt-2364134201a2.json` | `9d610639c630f77781db9204be7447bdf4d54a988f15d35804e0aec97b672450` |
| `expected/belt-375ffd8c6d31.json` | `contract-fixtures/poe2/expected/belt-375ffd8c6d31.json` | `82ddc6be3cfd42ebbb73867989dd43e44a268d5a2a2754320c5b8ed44774c54e` |
| `expected/belt-502455787f28.json` | `contract-fixtures/poe2/expected/belt-502455787f28.json` | `d76d3d22e7040c24adca657ba317eb4b71f1b5f9ec6dbfbfeecdf99b725ef005` |
| `expected/belt-50544a0e00d3.json` | `contract-fixtures/poe2/expected/belt-50544a0e00d3.json` | `1c30bc16712480b686c0e7ffb9a6faea14e3b3672482d4ac93679fa66c744b7d` |
| `expected/belt-50ccb331f346.json` | `contract-fixtures/poe2/expected/belt-50ccb331f346.json` | `b6d2f0252b96261a97e48a06a74b29e09b96e08471c7cbe176803f2d25da67e7` |
| `expected/belt-578658d7b533.json` | `contract-fixtures/poe2/expected/belt-578658d7b533.json` | `bd72ecdfad01625d1b51c8863083b345d76cf30116cd05c8fd4eaa653a96c77e` |
| `expected/belt-64f4fc682dec.json` | `contract-fixtures/poe2/expected/belt-64f4fc682dec.json` | `bedf8b7aa9e0d3c67fbc06db85a93e98d672cfa7480f87c48eca28fcbd6e7950` |
| `expected/belt-81080511d9ca.json` | `contract-fixtures/poe2/expected/belt-81080511d9ca.json` | `fdd60910f9b14243ed6bbef7808f0d8b6163156969a516ff1a21555c379b7187` |
| `expected/belt-8a97f3325487.json` | `contract-fixtures/poe2/expected/belt-8a97f3325487.json` | `e00745df198fbc541241988a73705c0afa87cba84cb040aa76fd5030e44b5bb3` |
| `expected/belt-92cd6bc20c68.json` | `contract-fixtures/poe2/expected/belt-92cd6bc20c68.json` | `9a1c8f62e5f5b5bfd59221f5761f30de2a134da56eec37d636f8df0b701800fc` |
| `expected/belt-9ee504010a77.json` | `contract-fixtures/poe2/expected/belt-9ee504010a77.json` | `47c80fd741223cfa245fae7cabc2918153825ae945320dabbe8324eb462db5c1` |
| `expected/belt-9eecde6334d6.json` | `contract-fixtures/poe2/expected/belt-9eecde6334d6.json` | `0140ae1c0ab1b835b0885e4c05ac17ede78a583e2022a50e9a40909d00728317` |
| `expected/belt-b607149d0b95.json` | `contract-fixtures/poe2/expected/belt-b607149d0b95.json` | `def5d19661c9e6039c86c0bfb37f8f8acc7b14cec361beb8f811428af94c6795` |
| `expected/belt-b6ea31791ba8.json` | `contract-fixtures/poe2/expected/belt-b6ea31791ba8.json` | `bca329993e5b9268c5a5f5ef8e1c3fb3822a5d779d2f20e527631d935ea2d9ee` |
| `expected/belt-b7b9bb40ffd3.json` | `contract-fixtures/poe2/expected/belt-b7b9bb40ffd3.json` | `b4f18a7d733ad6860c1442c4c94352b8c63c61a944e86a45fbfc9532b7737440` |
| `expected/belt-ce92ca4df9d2.json` | `contract-fixtures/poe2/expected/belt-ce92ca4df9d2.json` | `f71c342162db86f78f99e26bd39f7056edd4b3fabf1a197d8a5522981312d458` |
| `expected/belt-e3a0b3d34744.json` | `contract-fixtures/poe2/expected/belt-e3a0b3d34744.json` | `9c99354ba6536ef4d1cdbfc3349d2f826eb42ee7d8a67c433d6c9d5336942701` |
| `expected/belt-e73b7a4a9473.json` | `contract-fixtures/poe2/expected/belt-e73b7a4a9473.json` | `d8e86b4e4eba93f8ccd28076251f23537bde57c6811765a555657028405b7727` |
| `expected/belt-f10ac7961e6f.json` | `contract-fixtures/poe2/expected/belt-f10ac7961e6f.json` | `518961f430e56d1529fa4ae7261386fd459316e12b82f0d50c8da8e45c2092aa` |
| `expected/belt-f914dace5fca.json` | `contract-fixtures/poe2/expected/belt-f914dace5fca.json` | `d033ba87ed1a570d5090bb8e2097e2bee15608209f191dcb48ffcbb20dab18a4` |
| `expected/body-armour-024b1220738b.json` | `contract-fixtures/poe2/expected/body-armour-024b1220738b.json` | `61539a3b52df499dff5135e56ac818b6901959d7b794e43ab9761a117f20a33f` |
| `expected/body-armour-19df2b2619a4.json` | `contract-fixtures/poe2/expected/body-armour-19df2b2619a4.json` | `dc3c79c590f562b49c7bf7d7855cf544ddb0ba338f32d69b7dea818bcfc6d5d4` |
| `expected/body-armour-24e86c0385df.json` | `contract-fixtures/poe2/expected/body-armour-24e86c0385df.json` | `613fe03ec5f67dd919b162a0b9eadf57652e9abca0bc2957371d197291854507` |
| `expected/body-armour-32ea16be8068.json` | `contract-fixtures/poe2/expected/body-armour-32ea16be8068.json` | `67e68abd3d0112c17f191101f54ca7cb461ed193f07fc229959057c48ff060d1` |
| `expected/body-armour-33a16da2f317.json` | `contract-fixtures/poe2/expected/body-armour-33a16da2f317.json` | `05cc5dedef95341d1c6eaf90971b5faec8262645e452490f8ea0ee96e09cdca8` |
| `expected/body-armour-46457e88fd65.json` | `contract-fixtures/poe2/expected/body-armour-46457e88fd65.json` | `3c9215a4caed3a3fc9e2c7e657fd6b43f74bfbffa5a178ab6fdd3b1011e40faa` |
| `expected/body-armour-5e3b5e9c791d.json` | `contract-fixtures/poe2/expected/body-armour-5e3b5e9c791d.json` | `af35514fbfd99ced2c3552cdd45e647e8dfd47f45f3c8fbfeb508fbee5360fad` |
| `expected/body-armour-6b4658bab6a7.json` | `contract-fixtures/poe2/expected/body-armour-6b4658bab6a7.json` | `ad4e733002a43aa17a597c9f7dd07fa507235ac49cb678b4f05ad00971b0640f` |
| `expected/body-armour-6d8f78143429.json` | `contract-fixtures/poe2/expected/body-armour-6d8f78143429.json` | `0b1278ef455b846575919ab48a8b53dfae47fcddd48059b948a50753e03bb2ff` |
| `expected/body-armour-b24e23c996c0.json` | `contract-fixtures/poe2/expected/body-armour-b24e23c996c0.json` | `c3b8b8dcad9f4b405ca9f4c93e1d3b4b03e1bde80f74055517d992752620cd8e` |
| `expected/body-armour-b509dc31d88f.json` | `contract-fixtures/poe2/expected/body-armour-b509dc31d88f.json` | `9024c5cd877c16b9f138d698f391f003def5dbe0539d169896e64b49c51aa49b` |
| `expected/body-armour-b56d35a88b2e.json` | `contract-fixtures/poe2/expected/body-armour-b56d35a88b2e.json` | `46db14b754e9e6367d54bfb9aa20c0d4af9414d1ae57755ad6afbc17231ceb83` |
| `expected/body-armour-c0bd26fdfb84.json` | `contract-fixtures/poe2/expected/body-armour-c0bd26fdfb84.json` | `c7fa554f5be5f951e2fe9eb1769c558a5b04bc0de0d912f1574332dea18bb032` |
| `expected/body-armour-c64bdcab0956.json` | `contract-fixtures/poe2/expected/body-armour-c64bdcab0956.json` | `99b966487a020d60a173687a9546b5f771391c66271ad7d7959106fdb9601333` |
| `expected/body-armour-cf63822d7448.json` | `contract-fixtures/poe2/expected/body-armour-cf63822d7448.json` | `9343da128d758eb347949b358bafa81f9004456da7b4b56242eb457741d66e24` |
| `expected/body-armour-d03f6dfe9e7b.json` | `contract-fixtures/poe2/expected/body-armour-d03f6dfe9e7b.json` | `6889eafd4021d6b8a86b98d7d23fc6d61cd712baac3123f20c27c0e3f6d85013` |
| `expected/body-armour-d38e6c52ddbd.json` | `contract-fixtures/poe2/expected/body-armour-d38e6c52ddbd.json` | `67e96cfca77d2f5f457c084bff45b46a761d4613b16af990bfb668827f64f949` |
| `expected/body-armour-dda2f0163182.json` | `contract-fixtures/poe2/expected/body-armour-dda2f0163182.json` | `4735035d652697684bd76f8f7e2dbb40434ff28d6fe78230fe4ff1b3fbe5d78f` |
| `expected/body-armour-fcab5f4dec1f.json` | `contract-fixtures/poe2/expected/body-armour-fcab5f4dec1f.json` | `5f70d4575b38d35854961a67af7067f19bee985cc88e9bfe6cf64bc8d0304581` |
| `expected/boots-15f95056a48a.json` | `contract-fixtures/poe2/expected/boots-15f95056a48a.json` | `84dc76d0687c83c8e9a8bf3bd33b71d3d58fecb40c2ed44e847d18c35f02a386` |
| `expected/boots-19f135d314e2.json` | `contract-fixtures/poe2/expected/boots-19f135d314e2.json` | `846a9d69a3467af63dccc730d2e400fe70b5a20c0fabb30143d843de9e1d1627` |
| `expected/boots-19f6cb31a057.json` | `contract-fixtures/poe2/expected/boots-19f6cb31a057.json` | `d51ec06a14609bacc24ce62202ba00ad82af8ebb4c3d6dd902d7b5180b7e3960` |
| `expected/boots-19fc691e66ae.json` | `contract-fixtures/poe2/expected/boots-19fc691e66ae.json` | `d8e97608817061722287fd702c1b813d8f2798b1b57b8e0ef3f76be674da5315` |
| `expected/boots-1b6c9c4a0d75.json` | `contract-fixtures/poe2/expected/boots-1b6c9c4a0d75.json` | `fd431792165538ab8d1c74569a5a5c59576261dcac5dcd97de8680072c400f7d` |
| `expected/boots-58af35007360.json` | `contract-fixtures/poe2/expected/boots-58af35007360.json` | `82eb0841339fbf80151a13028696c3b35023a0b3682a9e1ace55589f8ea27ed6` |
| `expected/boots-78b46d7801d4.json` | `contract-fixtures/poe2/expected/boots-78b46d7801d4.json` | `e0c4b51f203aa9058c4fd5ed524325206eba190a0c45426fe106bfd0509f33a7` |
| `expected/boots-82c53ececc39.json` | `contract-fixtures/poe2/expected/boots-82c53ececc39.json` | `5209a6e0f222128c658e019c733c361da49bc9064519e37283ddc69215ee3e15` |
| `expected/boots-8e74c7bc9325.json` | `contract-fixtures/poe2/expected/boots-8e74c7bc9325.json` | `81e73e12290c0603acdcc6e8df7ce8d6fd9ce7f0925cacacfabd8d2e87d57b41` |
| `expected/boots-9ac512ca6762.json` | `contract-fixtures/poe2/expected/boots-9ac512ca6762.json` | `b1fb4dd1c8a1056216ed47a1bcebfa41b8749441be205e1afebf894c0ce32aa8` |
| `expected/boots-9c5e26574e5d.json` | `contract-fixtures/poe2/expected/boots-9c5e26574e5d.json` | `b52fe5545a543964b3b4d6f0246a6477c754c910a5168f394ab440366a0e7254` |
| `expected/boots-b1621ab97ec7.json` | `contract-fixtures/poe2/expected/boots-b1621ab97ec7.json` | `623e9a5b989824d39289490b73986dfe13575fc47d47ddef4063e6c1dfb63152` |
| `expected/boots-b2d1969ecd8b.json` | `contract-fixtures/poe2/expected/boots-b2d1969ecd8b.json` | `7ff2cf1900965e8cb68ca32452b1fb5823bad5453231ae0f2d46c1cba4257926` |
| `expected/boots-b465f9adedb4.json` | `contract-fixtures/poe2/expected/boots-b465f9adedb4.json` | `fe4520960d0b57c035ffaea80c02b4dc533ba484696c2c777381ae8f1b1ed32e` |
| `expected/boots-b4c85f25d064.json` | `contract-fixtures/poe2/expected/boots-b4c85f25d064.json` | `29ca0e21da91067a6145526b6e23c34e88c28cd289c90a980877ef85651e6c20` |
| `expected/boots-b58719d749a5.json` | `contract-fixtures/poe2/expected/boots-b58719d749a5.json` | `9976ae0f61885c1ba0f94aab3422273da78476ef7cbccfe9dfd431ddb5716a6f` |
| `expected/boots-bec9eb7af0d5.json` | `contract-fixtures/poe2/expected/boots-bec9eb7af0d5.json` | `ed8d96500839923986d1ee6686ae00183caeaef181102d9b5d124e63717c2069` |
| `expected/boots-c83073bdb63b.json` | `contract-fixtures/poe2/expected/boots-c83073bdb63b.json` | `28700910cf467e0525d6453e068dd9b9841c52ade945e20a79124592432be997` |
| `expected/boots-e9f515f1acde.json` | `contract-fixtures/poe2/expected/boots-e9f515f1acde.json` | `3cf26770f585c153dba7335554fefee130bbf6491aea37b3c5111b17d6a4c741` |
| `expected/boots-f86eb1590a23.json` | `contract-fixtures/poe2/expected/boots-f86eb1590a23.json` | `680be8d07d299f9e4e9dc29c449242835ea590f0f3ba1cbdd602c45daa7f519b` |
| `expected/boots-fc9e3f1fb8cb.json` | `contract-fixtures/poe2/expected/boots-fc9e3f1fb8cb.json` | `e3363c2db9f880a8efca067ad170c5a4ebb09af95f9e45c78361157ceef6fce0` |
| `expected/gloves-07b82442013f.json` | `contract-fixtures/poe2/expected/gloves-07b82442013f.json` | `f76bfe20e6f35bcecd2d366d16f0795a2cd2b8d5268a245dbc3dd853acd44422` |
| `expected/gloves-10b4c85099ba.json` | `contract-fixtures/poe2/expected/gloves-10b4c85099ba.json` | `8840c6dc3d162cc3d17cd14316db43df78faa6871e00145cb073ba5df32061fd` |
| `expected/gloves-1eb558d998b2.json` | `contract-fixtures/poe2/expected/gloves-1eb558d998b2.json` | `f9d1e156e716f99e885ff6e885d446e6d84e864b2cb5ecb338123d0a55c0ce88` |
| `expected/gloves-3bd5307f9815.json` | `contract-fixtures/poe2/expected/gloves-3bd5307f9815.json` | `a73de73bbc7fd789b07544d2c90d2c7747e7f3d5ed8975de9e582a0866edf3d9` |
| `expected/gloves-479f1fc9fdcf.json` | `contract-fixtures/poe2/expected/gloves-479f1fc9fdcf.json` | `4b329c13da2e9291804bb20e979213a1c5576a8b380d5a3d4813f27fddfd704a` |
| `expected/gloves-48f9282770cf.json` | `contract-fixtures/poe2/expected/gloves-48f9282770cf.json` | `02a811b3306ea0107741d00da7ad7fe03b8a46e63947635401ce74da6512ce21` |
| `expected/gloves-497b841089a5.json` | `contract-fixtures/poe2/expected/gloves-497b841089a5.json` | `2b80096216eb7fa87fd51e3e096372667558e91d8b41d7cc460470922026b4c0` |
| `expected/gloves-628c6026e93c.json` | `contract-fixtures/poe2/expected/gloves-628c6026e93c.json` | `39dd08195dc22829cf97cbf15303866041bf375a159df4a0b5bf35193a586208` |
| `expected/gloves-6665c8990d22.json` | `contract-fixtures/poe2/expected/gloves-6665c8990d22.json` | `932ad9afd6773a79aef6f3e221083d63a0dc2424439605648585278f8e3a89e5` |
| `expected/gloves-6991c9e9f235.json` | `contract-fixtures/poe2/expected/gloves-6991c9e9f235.json` | `d887fd75b381be5ba24d136579d3394f7b115d52ae8328abe021df058a06507c` |
| `expected/gloves-747722df2965.json` | `contract-fixtures/poe2/expected/gloves-747722df2965.json` | `4df9c76c9d275d039421eb0e6a60497c6055d80ff23a48ee203542b2e008efde` |
| `expected/gloves-7d6ebb8ecaf4.json` | `contract-fixtures/poe2/expected/gloves-7d6ebb8ecaf4.json` | `ea044f8702c8b207122b0cb87589296f48ac8f6b24ee541259db2771c513dfd9` |
| `expected/gloves-91cdbcd44066.json` | `contract-fixtures/poe2/expected/gloves-91cdbcd44066.json` | `21c990819802fc1282766d7fde981194e1f4e3f518f7504e8a0dc6c66aee47a8` |
| `expected/gloves-96124d2b336e.json` | `contract-fixtures/poe2/expected/gloves-96124d2b336e.json` | `e7d32fa49849a9b911df32eb0139576f6f090cdf1f8c1450eca412ab6fcd76f7` |
| `expected/gloves-99221a276d9a.json` | `contract-fixtures/poe2/expected/gloves-99221a276d9a.json` | `ce3b01de7d6c10c532ee622996b934cc350c95f0ae442906ed6da58503c7f690` |
| `expected/gloves-9bc020852a2b.json` | `contract-fixtures/poe2/expected/gloves-9bc020852a2b.json` | `c198325ccea2d65349e41fd984bbb488bb1d18276984416c10647081be8ddb6d` |
| `expected/gloves-a0196e843faf.json` | `contract-fixtures/poe2/expected/gloves-a0196e843faf.json` | `587ea5653765f7008c2668a1e7055bfec272de0dc05d1c8c15d35be62649f615` |
| `expected/gloves-ad72e4d5cfd7.json` | `contract-fixtures/poe2/expected/gloves-ad72e4d5cfd7.json` | `b6af2351319ca4795b673a4c0c2f19ec4975edc5674d3b63f38d68c6ab15e8ae` |
| `expected/gloves-ef2d3ac3bba6.json` | `contract-fixtures/poe2/expected/gloves-ef2d3ac3bba6.json` | `55df4f07a05e6654f8bc0a04689aff8eb584503750c95fdfc523cf5b5f992684` |
| `expected/gloves-f24c7151e414.json` | `contract-fixtures/poe2/expected/gloves-f24c7151e414.json` | `bb1439e7768c5f33d863272c25483cd62683c4b5d97b7ba08eba8f024b2bea18` |
| `expected/gloves-fa4681ba1864.json` | `contract-fixtures/poe2/expected/gloves-fa4681ba1864.json` | `2de89564f6b388f0a76ac754fcfec2056d271f467a9616314b19798f56ced3e4` |
| `expected/gloves-fd574789f296.json` | `contract-fixtures/poe2/expected/gloves-fd574789f296.json` | `d00b8f77ffd61f067761268538b0ed8a8c3f8d3467041bcfa9511c130e326154` |
| `expected/helmet-046d240b6e27.json` | `contract-fixtures/poe2/expected/helmet-046d240b6e27.json` | `fa9c5e673ab87dd29242a36a8dd7a01d41a2751ef91431dcc7c6f5292f083e5d` |
| `expected/helmet-06421fd54dca.json` | `contract-fixtures/poe2/expected/helmet-06421fd54dca.json` | `f2a523718890011bcae1ab45cac3efc98ac1363473868aa65b66c156bc4580e0` |
| `expected/helmet-10df2596ffd0.json` | `contract-fixtures/poe2/expected/helmet-10df2596ffd0.json` | `2e2ab27c897b918a2914bd14c60d62a0dfea563fd082bb53f4450a310f349fe5` |
| `expected/helmet-114ed54b199c.json` | `contract-fixtures/poe2/expected/helmet-114ed54b199c.json` | `a3fba0df968e3eebee4dea9afbd65e4cd6e6e977fffd04997382a56c13eed2f5` |
| `expected/helmet-15c1454151a5.json` | `contract-fixtures/poe2/expected/helmet-15c1454151a5.json` | `59d03c75273ea585b0d0ecc969b54124d7c36710a669eb791281ccf52ec27510` |
| `expected/helmet-1b1f0140a9eb.json` | `contract-fixtures/poe2/expected/helmet-1b1f0140a9eb.json` | `c4b6ed3b5b2991bb8858adf43c06a1da1cdd99ef20a424b5657ff7f93dc4a4fe` |
| `expected/helmet-2300732c0c58.json` | `contract-fixtures/poe2/expected/helmet-2300732c0c58.json` | `a7bf1a853682c007d61f25c6bb0cfe0bb69865fb50c9252df0069372c4ecddd4` |
| `expected/helmet-2bafbeb85d51.json` | `contract-fixtures/poe2/expected/helmet-2bafbeb85d51.json` | `f3a24bb5e325e622258549659234ffaedbd316d67340aa172b59f9a65c45f3e2` |
| `expected/helmet-306d803486b6.json` | `contract-fixtures/poe2/expected/helmet-306d803486b6.json` | `8e28bc7bb098023545d0dc41286ae19a9f1d8e821ff736256104accb3ef3bd06` |
| `expected/helmet-3f1d460e3681.json` | `contract-fixtures/poe2/expected/helmet-3f1d460e3681.json` | `ce85fd4ae85dc8f2cc07f6a22de4e9228be409b7e7bb0c08f3b92e8c36699b1d` |
| `expected/helmet-40ca52dc0480.json` | `contract-fixtures/poe2/expected/helmet-40ca52dc0480.json` | `a6c0e0a257c380647b6168dea565449b5d36ae49449e82d3be03e6ede5351463` |
| `expected/helmet-4e4c1f3f20bf.json` | `contract-fixtures/poe2/expected/helmet-4e4c1f3f20bf.json` | `522cb9feaa98b4ce146aceab3f7caa1be6a03cf664f1b8edd889b792c7458d9c` |
| `expected/helmet-4fec7307df3f.json` | `contract-fixtures/poe2/expected/helmet-4fec7307df3f.json` | `63ac95c8e0fa78b9fac861ddde4db64892cb6237dcee44a7ede4fca5eb015b75` |
| `expected/helmet-65ec9e3d9c64.json` | `contract-fixtures/poe2/expected/helmet-65ec9e3d9c64.json` | `e7e01fb6ffc1021e05ba29d7e5d2f5c887779c3ede0c6ac0d142c4f46106bc35` |
| `expected/helmet-6ba933ac8a7b.json` | `contract-fixtures/poe2/expected/helmet-6ba933ac8a7b.json` | `89d2813cc498320fa028e85913246345680a294c57f1d17f2ebaede9620c4da0` |
| `expected/helmet-75f66e4c4f6a.json` | `contract-fixtures/poe2/expected/helmet-75f66e4c4f6a.json` | `8cb28ed7c630c3649c87de987fa745653918765ecbec21ddca634d50925a9b5d` |
| `expected/helmet-7849207d0519.json` | `contract-fixtures/poe2/expected/helmet-7849207d0519.json` | `0c409875fa5d8ac79004516cda7f4628ce1ac24af1ed085f508129847e9e38f9` |
| `expected/helmet-7ee517477828.json` | `contract-fixtures/poe2/expected/helmet-7ee517477828.json` | `784d4ea69dea87fd5bf4cd9189b11735352f60340c1ff2a0e83da01c337b6958` |
| `expected/helmet-8c00e9100dfb.json` | `contract-fixtures/poe2/expected/helmet-8c00e9100dfb.json` | `ed4f382bf69dc1f02b96ec79cefde164c6ce5ae1ebf10438114767b0ba995389` |
| `expected/helmet-920694708ae2.json` | `contract-fixtures/poe2/expected/helmet-920694708ae2.json` | `29a4f61a93f6c5b902b177a17b3ba58a8130780795bb0ac436d28f7cbdc17ce0` |
| `expected/helmet-9f04f48c0a78.json` | `contract-fixtures/poe2/expected/helmet-9f04f48c0a78.json` | `b9a0864a132fdb5c90a914f676518f1bccc761b4c7fe4345c28124b771f48b5e` |
| `expected/helmet-9fd9d4f2f447.json` | `contract-fixtures/poe2/expected/helmet-9fd9d4f2f447.json` | `8a71c82cc593d19d4fc848fc3d3f8aa73a4841d600c9d400f8733628c7230f85` |
| `expected/helmet-a098ca022dc1.json` | `contract-fixtures/poe2/expected/helmet-a098ca022dc1.json` | `325a4158ecd9884cee2aaac7395e2aa609e831ddca3609f4027c1256982127e8` |
| `expected/helmet-a7ee07c40420.json` | `contract-fixtures/poe2/expected/helmet-a7ee07c40420.json` | `c4c58ed8481a628db0a1d485053f95514ee5119732d216332f26d69718fa0187` |
| `expected/helmet-a859c6b1ffc1.json` | `contract-fixtures/poe2/expected/helmet-a859c6b1ffc1.json` | `dc47559a8b982a789668601a6f4f563ade3318db45117f6f34094b8c21cb6f81` |
| `expected/helmet-b326813a0088.json` | `contract-fixtures/poe2/expected/helmet-b326813a0088.json` | `48250b51507c26c39b39f4c4277c66d3e8dd41e6db5ee8ac77a5b43f458d4662` |
| `expected/helmet-b650ea02843e.json` | `contract-fixtures/poe2/expected/helmet-b650ea02843e.json` | `9cb3dedb5da1ed64d23f1c42de2917feec86b211eb7b7557b584be1b5c60786d` |
| `expected/helmet-b73308dc6190.json` | `contract-fixtures/poe2/expected/helmet-b73308dc6190.json` | `8a4325888fc9b88c4d257bf1f08c639fbea9b342eb3b022ba2e7f34aabc7bf64` |
| `expected/helmet-b77607a0f10a.json` | `contract-fixtures/poe2/expected/helmet-b77607a0f10a.json` | `ccbd9af3baab0cf7495873fc894799d0c64a67d6adcf77a46186722094ef6ce8` |
| `expected/helmet-cddf277f754c.json` | `contract-fixtures/poe2/expected/helmet-cddf277f754c.json` | `c4d25669d42b62567d153447ea72e3888b2c43f772d3c0cde46c9f1f7427f822` |
| `expected/helmet-d5a85fbc5c06.json` | `contract-fixtures/poe2/expected/helmet-d5a85fbc5c06.json` | `1a845255c5dc8c84c998b68b63ce466cef4ee1989535509efd33a28de50c261a` |
| `expected/helmet-db9ed93c6368.json` | `contract-fixtures/poe2/expected/helmet-db9ed93c6368.json` | `8e38fbd2495760effb8fd4ac6b070f301d0e4e284d63bde7af3ec30d7240914e` |
| `expected/helmet-dc7d1554d6d7.json` | `contract-fixtures/poe2/expected/helmet-dc7d1554d6d7.json` | `4df24993c65f12042c344cf8503d84a692aa119abee5ed68aff7d6354ce0a295` |
| `expected/helmet-dc8150ff5f2e.json` | `contract-fixtures/poe2/expected/helmet-dc8150ff5f2e.json` | `e256ce757811e2dcf54012b514c88dd7ae24d9369c2a80603be663838ad7817a` |
| `expected/helmet-e089aac680b0.json` | `contract-fixtures/poe2/expected/helmet-e089aac680b0.json` | `6352409f6cda15d378425d3465c14a61cd555a5e601b0a2f3da08e6fd1cd1f63` |
| `expected/helmet-ec0035efa548.json` | `contract-fixtures/poe2/expected/helmet-ec0035efa548.json` | `5a18822bc2868b9d79800d1287b11995f917b427787bee0f66806d7588b87ef5` |
| `expected/helmet-f3f624e4cd0c.json` | `contract-fixtures/poe2/expected/helmet-f3f624e4cd0c.json` | `d1c7ac2382fb61e2ae85f017713908a91d66c9f21af33033718d87e1f9e2bf5d` |
| `expected/jewel-000a3a49dae1.json` | `contract-fixtures/poe2/expected/jewel-000a3a49dae1.json` | `3bca8a1398a5b52fc9c5677d7d93c872586688092fa4d12343c0d357cbaaf016` |
| `expected/jewel-062b35033965.json` | `contract-fixtures/poe2/expected/jewel-062b35033965.json` | `5c4e36ea8599ea8f4cfd529a877e24d16441a6a42dcab6de6f51e8946607dd67` |
| `expected/jewel-1b8ddb171bc2.json` | `contract-fixtures/poe2/expected/jewel-1b8ddb171bc2.json` | `5cc5aa39e46ad7d254b9d853aa51d79bb4275c3a331f14bd8f0472de2f071ec1` |
| `expected/jewel-2f182504c1a0.json` | `contract-fixtures/poe2/expected/jewel-2f182504c1a0.json` | `2cbbdeca73642bd1b68579647b8c0cf9e57befd7554f0d280ea0e3e596990092` |
| `expected/jewel-2f749f6505cb.json` | `contract-fixtures/poe2/expected/jewel-2f749f6505cb.json` | `5f4398a5480d7f877d5360bbcba697b83108287ad280cc6b2f17c62b588f2585` |
| `expected/jewel-67d4a128cdb8.json` | `contract-fixtures/poe2/expected/jewel-67d4a128cdb8.json` | `3a114c3262c0c4a3de6ba91c53b5066c336f5f215bfda908d05012ee27e07fb4` |
| `expected/jewel-7de42739ee38.json` | `contract-fixtures/poe2/expected/jewel-7de42739ee38.json` | `2fcf5c18c430d34aa4a8f7731ed649a81d61fc092818ce60dfcda587a550b58e` |
| `expected/jewel-800559d21386.json` | `contract-fixtures/poe2/expected/jewel-800559d21386.json` | `77322793af1a67fdf78d7e68fa14deb0cec6ad2e13bff8433f0e42dbf2b74ef0` |
| `expected/jewel-a64fb1cd34fb.json` | `contract-fixtures/poe2/expected/jewel-a64fb1cd34fb.json` | `70396bd7c24ac9233574c807f3e44d7a2e863d280d71917b5f24ecf3acdf68e1` |
| `expected/jewel-a9b0318e5b57.json` | `contract-fixtures/poe2/expected/jewel-a9b0318e5b57.json` | `f189d80d8595bd61546d502510b7e9270c9b98b6120e6cac7026c9396081ff96` |
| `expected/jewel-b11d032a3aa9.json` | `contract-fixtures/poe2/expected/jewel-b11d032a3aa9.json` | `e4bc491e67b42ccfd70f1de9a0f0318274971b9f167cc6dce0675cecbf622e8c` |
| `expected/jewel-b4bd5678ef9c.json` | `contract-fixtures/poe2/expected/jewel-b4bd5678ef9c.json` | `a2b38fb714daa43aac9e29dcda4e57a45f11c43421af7ca0685f1fdd83a34e9e` |
| `expected/jewel-bcf24c8828e6.json` | `contract-fixtures/poe2/expected/jewel-bcf24c8828e6.json` | `4f54f5fc2d314a058b6e1201aeac3539ccadba2fdf776cf7441766688794e8df` |
| `expected/jewel-bdfab23f1b44.json` | `contract-fixtures/poe2/expected/jewel-bdfab23f1b44.json` | `c288f99fa2290ecd408926a8d5a48d53e6614f8821c28503353ab75b6fc4f633` |
| `expected/jewel-dcfec62c198c.json` | `contract-fixtures/poe2/expected/jewel-dcfec62c198c.json` | `81cf206d3d3362b621de87d87a2a5ed794a3eec049ed870949aa521160ee3693` |
| `expected/jewel-e5e37c09733b.json` | `contract-fixtures/poe2/expected/jewel-e5e37c09733b.json` | `b8ebb1b13a038722a383361fa57f33ab50535c4e4cb72ffc7d24be639678cb41` |
| `expected/jewel-e79545e8e183.json` | `contract-fixtures/poe2/expected/jewel-e79545e8e183.json` | `0a322f26e9bdb791f881270c6a7c7dc691ea3661208602e92c9e80a7113662ed` |
| `expected/jewel-fd31041c8bcb.json` | `contract-fixtures/poe2/expected/jewel-fd31041c8bcb.json` | `1f2a56dc8e17eb0d4589f87f4db8f2b9cba929c26f38fbedf469d08e9e79d7b8` |
| `expected/ring-02ce66a28a99.json` | `contract-fixtures/poe2/expected/ring-02ce66a28a99.json` | `91aa81f2b8ab7bcc5db02dd1a45956247532eccf95115be906cddf3b168de682` |
| `expected/ring-09c4d8bda525.json` | `contract-fixtures/poe2/expected/ring-09c4d8bda525.json` | `46759e336d33b6a2adcf9c4bcc021e4acbfb466e987ac5ccf968046212fe9d57` |
| `expected/ring-12101201b44d.json` | `contract-fixtures/poe2/expected/ring-12101201b44d.json` | `63825ff869c9fcf05d1cf14d8df2bbcb652cc418a665bcd09e8c9c49ae43b4b7` |
| `expected/ring-1555dbd4c493.json` | `contract-fixtures/poe2/expected/ring-1555dbd4c493.json` | `4941327fad8c68a2f8f4d60852d5c6ff599ea8608fd58f49fe7cc57cfb740c9c` |
| `expected/ring-1f13ce9c3de0.json` | `contract-fixtures/poe2/expected/ring-1f13ce9c3de0.json` | `b895a2bcce7755d1f5408a5cb05451fa9e19898faf139553f0f02b5fd43f54f3` |
| `expected/ring-2d2a0bd92441.json` | `contract-fixtures/poe2/expected/ring-2d2a0bd92441.json` | `f002a23e8bd7fe50b97aab2a2a052e37b8a39674d127dd5a470c7f5de0104296` |
| `expected/ring-3365bfa0e5e7.json` | `contract-fixtures/poe2/expected/ring-3365bfa0e5e7.json` | `48c1614b39b13d614ff55ddcb78a944a754b5b47dc54fa15b1264f600a746ed6` |
| `expected/ring-352916f375b8.json` | `contract-fixtures/poe2/expected/ring-352916f375b8.json` | `30f5f67cafd9c8b72ffa2f9a76842188c76e23228089b336edba1f36681b11d6` |
| `expected/ring-45ca860f5a9a.json` | `contract-fixtures/poe2/expected/ring-45ca860f5a9a.json` | `90e33d1f36192a9d939393fedd4808cfc7210047d712aa236d01012653b4fe09` |
| `expected/ring-494e24d91497.json` | `contract-fixtures/poe2/expected/ring-494e24d91497.json` | `79066c1f66670661a40f492e5f4935016dbe09d01091f7c6db0d5d78506767dc` |
| `expected/ring-4bffa8226fd9.json` | `contract-fixtures/poe2/expected/ring-4bffa8226fd9.json` | `d4184766f143e05323048f0cbc50ba6178ac867e21e06cfa33263848493feedb` |
| `expected/ring-4c4ca5515e47.json` | `contract-fixtures/poe2/expected/ring-4c4ca5515e47.json` | `048e15454f23092a74b2e06987b3e5aa2e276c323166e46ef4e2b77d75b17b09` |
| `expected/ring-64899581ce01.json` | `contract-fixtures/poe2/expected/ring-64899581ce01.json` | `f262bc283a6a95eac2aee117d4043c07ea725e38284b759c80dcfcc564eda4f8` |
| `expected/ring-69400a7cb1ac.json` | `contract-fixtures/poe2/expected/ring-69400a7cb1ac.json` | `8624637e3027861a6caf4b5305109c09bcf3e35b5be6eacd4f504f4ee56a02ec` |
| `expected/ring-72b39432bc65.json` | `contract-fixtures/poe2/expected/ring-72b39432bc65.json` | `47d4833e0a6e6fc20de96922b4a14ec620ca1ae79c14d323c0764912372d640b` |
| `expected/ring-85cb865c1024.json` | `contract-fixtures/poe2/expected/ring-85cb865c1024.json` | `abe61723d684c49b2a21eb0d91848d7a9f13dd9a51f6f49b666c025303017149` |
| `expected/ring-a0d328939ef5.json` | `contract-fixtures/poe2/expected/ring-a0d328939ef5.json` | `7caa70933102d74806ed49321cdbf2f42f614e0fadf190628f722285f799bde8` |
| `expected/ring-aa558c5196bf.json` | `contract-fixtures/poe2/expected/ring-aa558c5196bf.json` | `e76466d9c3b7199c539376955c1b479f9a0ac15d597c1e11891e20a055d5d9a0` |
| `expected/ring-ad951c07aff5.json` | `contract-fixtures/poe2/expected/ring-ad951c07aff5.json` | `e7c86a1351fac90ce6fe8a0dffac7cf1a93f145c8e9e84eb1ddfb5d0497c1b3c` |
| `expected/ring-b2849c6d4716.json` | `contract-fixtures/poe2/expected/ring-b2849c6d4716.json` | `8e2a85ed5c8f8b72b64deed6e8ee973df6c000ee503cbeeb64d9f94ac05f796f` |
| `expected/ring-b70390a7f93b.json` | `contract-fixtures/poe2/expected/ring-b70390a7f93b.json` | `89ee4d0d492e18ec35df4ece3457e3ae0b39d2d6aaec3df6b13b23562cc0d005` |
| `expected/ring-c827544655db.json` | `contract-fixtures/poe2/expected/ring-c827544655db.json` | `6d17818e2232a9f339d5165d7d08cbafd75d577989a6fd346ab2b7c9505cbeb9` |
| `expected/ring-d2e7e0a76e4c.json` | `contract-fixtures/poe2/expected/ring-d2e7e0a76e4c.json` | `6b9d2ae9eb8f890fce935db464befac8c1d618e8d327eb0592be836339fe35fe` |
| `expected/ring-d374f46f9bdb.json` | `contract-fixtures/poe2/expected/ring-d374f46f9bdb.json` | `f5799b3cf2ddd6a66885ca315c7f828903747abdb6917797c62d44351a319364` |
| `expected/ring-d3b04afd8bf8.json` | `contract-fixtures/poe2/expected/ring-d3b04afd8bf8.json` | `c0bd6bdfec530369038464f9bea861d6086845eb069e49b4a8cd502364a29d61` |
| `expected/ring-df6bd320b997.json` | `contract-fixtures/poe2/expected/ring-df6bd320b997.json` | `63421b91fa386c59fe4849e153da6388f44c953b179cb21f5be19114767a3480` |
| `expected/ring-e05bb9c606a3.json` | `contract-fixtures/poe2/expected/ring-e05bb9c606a3.json` | `c703268dd3f842f4302decab70d3e52356f830c7051f1f62164c5a7356fa6d28` |
| `expected/ring-ee47bbad23fa.json` | `contract-fixtures/poe2/expected/ring-ee47bbad23fa.json` | `04fe3b8dad78dfca30eb3585c5416f3b371bca4e3a08c35be3b58d54d0bf3991` |
| `expected/spec-body-armour-high-value.json` | `contract-fixtures/poe2/expected/spec-body-armour-high-value.json` | `dac9e0ef802e79888af42cfe55b0bc7f7c391790b083cdc3f0883a8001a626db` |
| `expected/spec-bow-fractured.json` | `contract-fixtures/poe2/expected/spec-bow-fractured.json` | `297b441dd076e9bd27403eeda41ffa242f9eb490cdc7e169befc9a9279e641cb` |
| `expected/spec-bow-rare-item.json` | `contract-fixtures/poe2/expected/spec-bow-rare-item.json` | `9127affe8fa6aaf9732aadc3283246bc848591499756877a027a7c35217097e3` |
| `expected/spec-bow-three-augments.json` | `contract-fixtures/poe2/expected/spec-bow-three-augments.json` | `7c2df456d5d5fac352670f8c0e985a92b01e337f2d30ed61cb55824812a68403` |
| `expected/spec-crossbow-all-modifier-types.json` | `contract-fixtures/poe2/expected/spec-crossbow-all-modifier-types.json` | `500b94af8082cfd37f46ae840d442219a4b1d632dbd89064b4df08f929badab6` |
| `expected/spec-crossbow-high-damage.json` | `contract-fixtures/poe2/expected/spec-crossbow-high-damage.json` | `91c043779dbad6d37590bc199724a0ced3e0a0aad500ea96b2f9cf44f2b754d5` |
| `expected/spec-game-magic-charm.json` | `contract-fixtures/poe2/expected/spec-game-magic-charm.json` | `75bd5275a4b7b8b322ceff822c751a06df0c2c7be9c22edc356ca4698356f43b` |
| `expected/spec-game-magic-relic.json` | `contract-fixtures/poe2/expected/spec-game-magic-relic.json` | `bd4fc7de895bd2ee738ef9041dc5955857c61fd17391dd051faeccd831091557` |
| `expected/spec-game-unique-quiver.json` | `contract-fixtures/poe2/expected/spec-game-unique-quiver.json` | `a99587f5396f9dacc9afd3e412d3ebab2ac915811e5274648840acb542ca23c0` |
| `expected/spec-hand-buckler-evasion.json` | `contract-fixtures/poe2/expected/spec-hand-buckler-evasion.json` | `1b60724fedf8aafbc538498bac4e23817f39fa0a6cb66c8bcb1b85c0e6f4d195` |
| `expected/spec-hand-focus-energy-shield.json` | `contract-fixtures/poe2/expected/spec-hand-focus-energy-shield.json` | `21a0a8f2e208f4311fc04776d33da6db60ede1ef5704b74524ee87791677ea6e` |
| `expected/spec-hand-magic-charm-quality-23.json` | `contract-fixtures/poe2/expected/spec-hand-magic-charm-quality-23.json` | `588a87b866bf1068d46395d554912bc774c66b7bb5a8ffb1f117fce148fa6991` |
| `expected/spec-hand-magic-flask-enchant.json` | `contract-fixtures/poe2/expected/spec-hand-magic-flask-enchant.json` | `d700a1ba8f1ee8b1b07d916c02ea14a556be88390ac7d1e5e8314f06c65b00b3` |
| `expected/spec-hand-magic-jewel-help.json` | `contract-fixtures/poe2/expected/spec-hand-magic-jewel-help.json` | `38bac75ec0d6606c5610e5a796d0efa2bc20ac48a1e44583b0427edd656888c8` |
| `expected/spec-hand-magic-jewel.json` | `contract-fixtures/poe2/expected/spec-hand-magic-jewel.json` | `f83a00dbdc060ad3e95b5c11c49d352d889f1309f142442c08cb4ca50b1cee05` |
| `expected/spec-hand-magic-life-flask.json` | `contract-fixtures/poe2/expected/spec-hand-magic-life-flask.json` | `aadaf9043a75636c07b7dcfd62c55a98dda195b27cc8957165ca6be00755b3fa` |
| `expected/spec-hand-magic-mana-flask.json` | `contract-fixtures/poe2/expected/spec-hand-magic-mana-flask.json` | `ead48ca4d6a4e4ddfa6809001cd4451182dbd413ba5e784c48881a9587c8191e` |
| `expected/spec-hand-magic-quiver.json` | `contract-fixtures/poe2/expected/spec-hand-magic-quiver.json` | `6a582ff3bb3687dcfdf80bd083aed6d5ae82ed538b8d0ce0be87992951fa6e48` |
| `expected/spec-hand-magic-ring-corrupted.json` | `contract-fixtures/poe2/expected/spec-hand-magic-ring-corrupted.json` | `ff41f3c21a807d89c81d19b1dc9974349aa5265aa4eb577435d69a1c0ac99b7c` |
| `expected/spec-hand-magic-ring.json` | `contract-fixtures/poe2/expected/spec-hand-magic-ring.json` | `d590d673d671fa0d5184b8762dd72fc86cd144db8bd2fe1396c9582806ab2d06` |
| `expected/spec-hand-magic-shield.json` | `contract-fixtures/poe2/expected/spec-hand-magic-shield.json` | `90aa49e5722239c077bacab5b521461b473e48e03fd12e0ddc862f5bfa4c3a5d` |
| `expected/spec-hand-magic-tablet.json` | `contract-fixtures/poe2/expected/spec-hand-magic-tablet.json` | `074e9809cf7dcbdf829d0274ca0a04d9ccf3d484be5bf4b4bd6a2e39cc545c5a` |
| `expected/spec-hand-magic-waystone.json` | `contract-fixtures/poe2/expected/spec-hand-magic-waystone.json` | `6294fbda3f57eb2d909afa0fc3bc9b514fff4b8637561c4a9e474d52341bd7c8` |
| `expected/spec-hand-normal-body-armour.json` | `contract-fixtures/poe2/expected/spec-hand-normal-body-armour.json` | `9d697e37d405b411c144fdd3af7e401dcc07e9d28e02b943cef091548ac5e3db` |
| `expected/spec-hand-normal-bow.json` | `contract-fixtures/poe2/expected/spec-hand-normal-bow.json` | `ca0f2f685499c6bca88cf2c59e269368a5c09f8f9ac30b2a3e751e858e5e5f62` |
| `expected/spec-hand-normal-ring.json` | `contract-fixtures/poe2/expected/spec-hand-normal-ring.json` | `dfb56fef1e45064543d8b204e586f5c030274852697c12658825dd4d48fa7a51` |
| `expected/spec-hand-one-hand-mace-lightning.json` | `contract-fixtures/poe2/expected/spec-hand-one-hand-mace-lightning.json` | `d99d0b2b33b638b5db457efff9c5f839ba725ca29f5c576d0ad2c59315e2e360` |
| `expected/spec-hand-quarterstaff-physical.json` | `contract-fixtures/poe2/expected/spec-hand-quarterstaff-physical.json` | `e6c9e4d576d646bc14666ba704762d388b0f29c945540a7e87c6d00eae101352` |
| `expected/spec-hand-rare-jewel-help.json` | `contract-fixtures/poe2/expected/spec-hand-rare-jewel-help.json` | `f5ee4b98d6ed1510d64b091eb2201df5e43149971f4bf60a698dc25799a1fd9e` |
| `expected/spec-hand-rare-quiver.json` | `contract-fixtures/poe2/expected/spec-hand-rare-quiver.json` | `28a535f9d440304e7e41b7ac29545acce0288465a10f45b8ff5d6f82e7ea7ca1` |
| `expected/spec-hand-rare-tablet.json` | `contract-fixtures/poe2/expected/spec-hand-rare-tablet.json` | `b37c1346c4b4d37101b4b61a5a8283756768552ec79dbb492ad6ddddc97d840e` |
| `expected/spec-hand-shield-hybrid-block.json` | `contract-fixtures/poe2/expected/spec-hand-shield-hybrid-block.json` | `d265ba2e7195ed376d61b37f578a0ce8dbb06399d30527d1ddc0d5a591fe8f9b` |
| `expected/spec-hand-staff-item-level-84.json` | `contract-fixtures/poe2/expected/spec-hand-staff-item-level-84.json` | `22ca02da11e04b44c3772aad96141515b6e3698863113944a7aa3e245d0f8676` |
| `expected/spec-hand-staff-quality-section.json` | `contract-fixtures/poe2/expected/spec-hand-staff-quality-section.json` | `b2136a6c08ccae6c487c3f1c8559935c9dc7257186e968529995f699be17d9e0` |
| `expected/spec-hand-talisman.json` | `contract-fixtures/poe2/expected/spec-hand-talisman.json` | `aab0d0d30cc3afa12c860474a230e9735f51302235ce3a384b21264b48c1b634` |
| `expected/spec-hand-two-hand-mace-corrupted-sockets.json` | `contract-fixtures/poe2/expected/spec-hand-two-hand-mace-corrupted-sockets.json` | `8a068d5bde573da3b73298674d644e1c56a25936ea36d161d6f531d5d7e74008` |
| `expected/spec-hand-two-hand-sword-corrupted-low-quality.json` | `contract-fixtures/poe2/expected/spec-hand-two-hand-sword-corrupted-low-quality.json` | `d53b84275fdf5ba25ee40503fe9ac91e19000a425cf2ab12553bffb52326f1d4` |
| `expected/spec-hand-unique-belt-corrupted-note.json` | `contract-fixtures/poe2/expected/spec-hand-unique-belt-corrupted-note.json` | `0aeaa6cc11fd0419b9a22fc624603d8b2b9424245b35ae8dbaeb3404f5d1ee9c` |
| `expected/spec-hand-unique-belt.json` | `contract-fixtures/poe2/expected/spec-hand-unique-belt.json` | `2d49d88be6b0815dd27732fbc6456a6bedb0b04fba222d1d7d7f15ea33c5e27f` |
| `expected/spec-hand-unique-charm.json` | `contract-fixtures/poe2/expected/spec-hand-unique-charm.json` | `0f580c99dcd0827bb29de9de8a87f23ea6d330fc75d859c0bd88668ddbbfc317` |
| `expected/spec-hand-unique-flask-enchant.json` | `contract-fixtures/poe2/expected/spec-hand-unique-flask-enchant.json` | `0b356e50e61ea6186ba4bf2a2180401d2a8ab7f7d4139488e8e8b118ff1616e9` |
| `expected/spec-hand-unique-flask.json` | `contract-fixtures/poe2/expected/spec-hand-unique-flask.json` | `1c91e5893ff0b1399da952a8fea2067d40ea08ab8d5eb3df383fccbbb9530dcc` |
| `expected/spec-hand-unique-focus-rune.json` | `contract-fixtures/poe2/expected/spec-hand-unique-focus-rune.json` | `84cde2975ed16a5317e2c7570a2e539feb3b2c6749245e63cc636c8374293d55` |
| `expected/spec-hand-unique-jewel-help.json` | `contract-fixtures/poe2/expected/spec-hand-unique-jewel-help.json` | `c2953a3f9e180868039812a19703a073057fa13e2f112eecaa9cd4549fe5b83f` |
| `expected/spec-hand-unique-jewel-radius.json` | `contract-fixtures/poe2/expected/spec-hand-unique-jewel-radius.json` | `5809dc5010cffb767c8301de5dbe8d6bb1ad03331a2f5a2f73f67e629a646d33` |
| `expected/spec-hand-unique-relic.json` | `contract-fixtures/poe2/expected/spec-hand-unique-relic.json` | `60276b5053d6eaa0d7c035afd7cdccc1a73149c3374e2f9548d8aba2f29ad08a` |
| `expected/spec-hand-unique-runemastered-fixed.json` | `contract-fixtures/poe2/expected/spec-hand-unique-runemastered-fixed.json` | `1b97e289b5d00702f8ff3c6b52dbc291a1bb1f51838be0a63421cabf4a58d631` |
| `expected/spec-hand-unique-unknown.json` | `contract-fixtures/poe2/expected/spec-hand-unique-unknown.json` | `c40e588907f4f7274d2a1d93090ac3aa38c6ea179ebf828bdd28e0f2df919667` |
| `expected/spec-magic-item.json` | `contract-fixtures/poe2/expected/spec-magic-item.json` | `08d2b24528780a48f5ab1e8a5a9a22e9c2bf82a84905d20cf0f43358eb61bf60` |
| `expected/spec-rare-map.json` | `contract-fixtures/poe2/expected/spec-rare-map.json` | `9bc85fb46d6c0f2232b1d4f7b21fb93fee5f5c06f16fe69f6ba3a542ecbdfd2a` |
| `expected/spec-sceptre-inc-spirit.json` | `contract-fixtures/poe2/expected/spec-sceptre-inc-spirit.json` | `fcc956eec257a3732132fc122f9b93e3f8abfa54f1f4b17f45e575367214096d` |
| `expected/spec-unique-item.json` | `contract-fixtures/poe2/expected/spec-unique-item.json` | `c3a29526151dd3493de93a31b33bb7660760b9a139d70d4f59fd21460c0f3710` |
| `expected/spec-wand-rare-item.json` | `contract-fixtures/poe2/expected/spec-wand-rare-item.json` | `3f25a2fdf04ff3e9574e72717ebb33254ff4ace15117979868357b991c20ee3e` |
| `tfx/amulet-rare.txt` | `service-dotnet/tests/fixtures/poe2/amulet-rare.txt` | `521810f07f9ef4044747f3a39350a371b039a30221af6ecfdaa20811b707cc7c` |
| `tfx/belt-rare.txt` | `service-dotnet/tests/fixtures/poe2/belt-rare.txt` | `5996ce7f4d83ede6a8743ac1239be02aa75c50037d43782bda3f2df689585fb1` |
| `tfx/belt-unique-unidentified-single-base.txt` | `service-dotnet/tests/fixtures/poe2/belt-unique-unidentified-single-base.txt` | `bacd7401e92dd00856efcfe093c92b07b2fdecbffb5f581322d3683deca3be52` |
| `tfx/belt-unique-unidentified.txt` | `service-dotnet/tests/fixtures/poe2/belt-unique-unidentified.txt` | `9ac261b8349fc6b840b83902eb54bbc23611c8ea3600d00cd57b6c5d88e1d675` |
| `tfx/belt-unique.txt` | `service-dotnet/tests/fixtures/poe2/belt-unique.txt` | `980f6774551ba5a05b446bb19cfd491796172dfa53b8d687d358a6c0675f8c46` |
| `tfx/body-armour-normal-sockets.txt` | `service-dotnet/tests/fixtures/poe2/body-armour-normal-sockets.txt` | `3fcc3b433a05227a7b4d31a823e53e4c4208ee19791dcf797064be8dfa2fbd3e` |
| `tfx/body-armour-normal.txt` | `service-dotnet/tests/fixtures/poe2/body-armour-normal.txt` | `e075e69e4ce0bdb4ff3c492f6aeb4b99b34b11ae0c2d10e33fd3f2f5999a9689` |
| `tfx/body-armour-rare.txt` | `service-dotnet/tests/fixtures/poe2/body-armour-rare.txt` | `d9a43d56dffe403b5f1bafb90e3dcdf5505ac0cf2136128b22a30bbfea12241f` |
| `tfx/bow-normal.txt` | `service-dotnet/tests/fixtures/poe2/bow-normal.txt` | `18db21b298e948e967e07c3e9b33a27f9df25a0c4b4e29c50002e8804e413c7c` |
| `tfx/bow-rare.txt` | `service-dotnet/tests/fixtures/poe2/bow-rare.txt` | `d104507110875637960714e68f70062c6d716fb1aa010acbfe3510bd85a00cc3` |
| `tfx/charm-magic.txt` | `service-dotnet/tests/fixtures/poe2/charm-magic.txt` | `19acaceaa8f6253e165c466741cd4140f9eff8464639ed490688eb2e6723720e` |
| `tfx/charm-normal-base.txt` | `service-dotnet/tests/fixtures/poe2/charm-normal-base.txt` | `51480ea1b82208a901e02f0d6c093cac0c31b7eaf9ebc2200f19a411d0cfcc1f` |
| `tfx/charm-unique.txt` | `service-dotnet/tests/fixtures/poe2/charm-unique.txt` | `a7fe3b1d9eaf98fdeb3e63d80acba31c5a185077646d02abe60c65fe2a285c3d` |
| `tfx/exchange-abyss-bone.txt` | `service-dotnet/tests/fixtures/poe2/exchange-abyss-bone.txt` | `127e47562f89365f54d973aae320f1a767b3a74f5e6e60ddd6f19794748bdbe1` |
| `tfx/exchange-breachstone.txt` | `service-dotnet/tests/fixtures/poe2/exchange-breachstone.txt` | `c0b03beb2c65954b8aed12240e4d099c0827075a654a1d35adf53571273fe228` |
| `tfx/exchange-catalyst.txt` | `service-dotnet/tests/fixtures/poe2/exchange-catalyst.txt` | `184a7d307060352eb08d487705579efada58c0891fb31ff6e94f06ff9697994f` |
| `tfx/exchange-currency-alchemy.txt` | `service-dotnet/tests/fixtures/poe2/exchange-currency-alchemy.txt` | `15eb339bdebb99d5c379186b5d595413f97575fd17e16d6ea7278536b9efa111` |
| `tfx/exchange-essence.txt` | `service-dotnet/tests/fixtures/poe2/exchange-essence.txt` | `d435b17a94d693c13b3df407bd68787ee8b4a502f45609aa14623540f073d8c1` |
| `tfx/exchange-flux.txt` | `service-dotnet/tests/fixtures/poe2/exchange-flux.txt` | `6c97e24fc3d0be776a3a9e1b7f18b3ca6af2cf6528ce72df0a14185a16240e5b` |
| `tfx/exchange-idol.txt` | `service-dotnet/tests/fixtures/poe2/exchange-idol.txt` | `b448775e75992371913b1bb0f585998076fbb39a532c9311ba246af2eb29969a` |
| `tfx/exchange-lineage-gem.txt` | `service-dotnet/tests/fixtures/poe2/exchange-lineage-gem.txt` | `95d3541fc8c7a9f355dfad9f61d0e0fa4eefd134c5cc1b97302401b5020dff27` |
| `tfx/exchange-liquid-emotion.txt` | `service-dotnet/tests/fixtures/poe2/exchange-liquid-emotion.txt` | `820dfab9c8fd64afc454e11d05c37ebdbabf8d1f1dd2c0acfd9474e5240c20e2` |
| `tfx/exchange-omen.txt` | `service-dotnet/tests/fixtures/poe2/exchange-omen.txt` | `8312ab7c836fabd310171b45bfdb69e57b15df06b9c28496eeb1dbfc64f1e702` |
| `tfx/exchange-pinnacle-fragment.txt` | `service-dotnet/tests/fixtures/poe2/exchange-pinnacle-fragment.txt` | `df6db63df0d04ec48f5c9899882e1fb6daad726bbb8d19ac804e7a10264d1904` |
| `tfx/exchange-rune.txt` | `service-dotnet/tests/fixtures/poe2/exchange-rune.txt` | `442a4efb2f95e20329eaff61e62eef0645066722dddace035e5afcadf8bc3e01` |
| `tfx/exchange-soul-core.txt` | `service-dotnet/tests/fixtures/poe2/exchange-soul-core.txt` | `0be0cedba48f57402c8005b30ad7e681f70d386c98075b003a32a2d6e244447e` |
| `tfx/exchange-splinter.txt` | `service-dotnet/tests/fixtures/poe2/exchange-splinter.txt` | `a0d7709e3ee32ec3411c48da038af1c7fd60a7a47f015f20bd1b5ff124bef216` |
| `tfx/exchange-vault-key.txt` | `service-dotnet/tests/fixtures/poe2/exchange-vault-key.txt` | `a55d4df86dcf509abdd4dbdca09a71baff4ba94ad8f67aee738e82f24895c1e9` |
| `tfx/flask-life-magic.txt` | `service-dotnet/tests/fixtures/poe2/flask-life-magic.txt` | `4c3ede95528613dffd75642a767146358a206f118d342fce489ebdcac5230de4` |
| `tfx/flask-life-normal.txt` | `service-dotnet/tests/fixtures/poe2/flask-life-normal.txt` | `cfea41b7defb4fe1b001a44b92e05e543686e956ca96562a763bf8c527ac121d` |
| `tfx/flask-mana-magic.txt` | `service-dotnet/tests/fixtures/poe2/flask-mana-magic.txt` | `09caedac8199fa2bc0ea5dc4ae364e9ed4b4e545ca76a1411d3820a2ed6ccfbe` |
| `tfx/flask-unique.txt` | `service-dotnet/tests/fixtures/poe2/flask-unique.txt` | `0dff88caf84778949288bb6c04551ccae4af7c68f7cd6db77631164f7cd403c2` |
| `tfx/helmet-unique-unidentified-no-implicit.txt` | `service-dotnet/tests/fixtures/poe2/helmet-unique-unidentified-no-implicit.txt` | `480dd5aecaff96889b226840d25364c33e4d72b174ce083149c5d5443cbffa85` |
| `tfx/jewel-magic.txt` | `service-dotnet/tests/fixtures/poe2/jewel-magic.txt` | `dc72594e43a457490c09c5ee63c69b3f68b555dd26109078c0dc8f5acb60e7c0` |
| `tfx/jewel-rare.txt` | `service-dotnet/tests/fixtures/poe2/jewel-rare.txt` | `8a297dc3110f53f60860abd33784eddecd0902dcc640877ebb7b5a9faeb7991b` |
| `tfx/logbook-normal.txt` | `service-dotnet/tests/fixtures/poe2/logbook-normal.txt` | `67c08278b04636f26fe7eb39443a2954fec344fc53a312902f1a31e7e8f909c8` |
| `tfx/poe1-ring-rare.txt` | `service-dotnet/tests/fixtures/poe2/poe1-ring-rare.txt` | `a0a6706353dbf0b00e4bf145b4a9bf088e6ae18f674b91ed950846f0e8f767fc` |
| `tfx/quest-vial-of-sacred-water.txt` | `service-dotnet/tests/fixtures/poe2/quest-vial-of-sacred-water.txt` | `89dbe88d951303ab1b08e1fa0ca7e281835b72b1dc0d11e9c5c3a53b010dfcd9` |
| `tfx/quiver-magic.txt` | `service-dotnet/tests/fixtures/poe2/quiver-magic.txt` | `76a247e09c4be208118770bb73199c8aba7e844391fd298c044454c1d0c937e6` |
| `tfx/quiver-normal.txt` | `service-dotnet/tests/fixtures/poe2/quiver-normal.txt` | `abef7ea0b75c35441c8f00564742079855e7ca01e44ab797e41b3e8f48942e31` |
| `tfx/quiver-rare.txt` | `service-dotnet/tests/fixtures/poe2/quiver-rare.txt` | `26bb1940c307284d59bb4cbcb9360f43b1deeb88f1678e268307ea0c0f1364fa` |
| `tfx/quiver-unique.txt` | `service-dotnet/tests/fixtures/poe2/quiver-unique.txt` | `3298eedb06cb3ef1621ffc6f149e658d3bde1d4c3a0d27316444475d92a3a677` |
| `tfx/relic-magic.txt` | `service-dotnet/tests/fixtures/poe2/relic-magic.txt` | `0c0ec0af6d886fc16924fe6265d9e99d8f8c6606212604dbae9e2cecb8c3941c` |
| `tfx/relic-normal.txt` | `service-dotnet/tests/fixtures/poe2/relic-normal.txt` | `26e33f58a4020a6a8b145d5f0127c55427b5e3e13a587c6e13be3af709d7a36c` |
| `tfx/relic-unique.txt` | `service-dotnet/tests/fixtures/poe2/relic-unique.txt` | `ad69186bfeff2417a329987e03a3f22c72d3a61acbf623b5a05cb280fa6a6af7` |
| `tfx/ring-normal.txt` | `service-dotnet/tests/fixtures/poe2/ring-normal.txt` | `584b4f966f9728ac555ff696a3d5b29a2c4da955bb6030dc8f79f6559c830d66` |
| `tfx/ring-rare.txt` | `service-dotnet/tests/fixtures/poe2/ring-rare.txt` | `3e7594aa1e598d219afc0636648354bd519f96d71085b88bb7e21addb6093c50` |
| `tfx/ring-unique-unknown.txt` | `service-dotnet/tests/fixtures/poe2/ring-unique-unknown.txt` | `78a2d070dc863edae88726dedba9b8d34cec42e3216f81a239ee25f89fb037ec` |
| `tfx/sceptre-rare-desecrated-grants-skill.txt` | `service-dotnet/tests/fixtures/poe2/sceptre-rare-desecrated-grants-skill.txt` | `a402055cee7d6b7731e880c1164a1ba17fea12f590cce52fd9b1195be8c31465` |
| `tfx/shield-magic.txt` | `service-dotnet/tests/fixtures/poe2/shield-magic.txt` | `e75cebd247be20f68a08d377d76cd6febee7b5300a4196c5dab2dd7d5cb80f78` |
| `tfx/skill-gem-frost-bomb.txt` | `service-dotnet/tests/fixtures/poe2/skill-gem-frost-bomb.txt` | `606a865ac822af5fc6270d0f802767c4340addf51d90ba097f7405c7a2e92af4` |
| `tfx/skill-gem-whirling-slash.txt` | `service-dotnet/tests/fixtures/poe2/skill-gem-whirling-slash.txt` | `3cd5d3163ce77129687404bfc0052c02b7a5d84d9889da3e128165a44bf94d37` |
| `tfx/support-gem-elemental-armament.txt` | `service-dotnet/tests/fixtures/poe2/support-gem-elemental-armament.txt` | `1274d227ea146fc279ac391c88fb707c22d9d3bfe4450dc2be7ac3ddd7260cda` |
| `tfx/tablet-magic.txt` | `service-dotnet/tests/fixtures/poe2/tablet-magic.txt` | `224fd21c421fbf75fae3da3827c478f6edad4fadd380f25e4c67fe99c0c84b6b` |
| `tfx/tablet-normal.txt` | `service-dotnet/tests/fixtures/poe2/tablet-normal.txt` | `47b4a0f880955c2fded460e0737eaef2db8679ce88522d1735556d44ef1f6639` |
| `tfx/trial-coin-djinn-barya-1-trial.txt` | `service-dotnet/tests/fixtures/poe2/trial-coin-djinn-barya-1-trial.txt` | `0643e1537df86cc01988b1393a42b29a81d35a383d10a247515d5651c048c957` |
| `tfx/trial-coin-djinn-barya-3-trials.txt` | `service-dotnet/tests/fixtures/poe2/trial-coin-djinn-barya-3-trials.txt` | `fe83e9968b0cf35d01de0706952f1dd97e1d089bad270d1c4a07c3ae6b1fecb2` |
| `tfx/uncut-skill-gem-level-2.txt` | `service-dotnet/tests/fixtures/poe2/uncut-skill-gem-level-2.txt` | `758901b07c01191d648fa605131cf12c189d226940efefa3451fa35eb87ce469` |
| `tfx/uncut-skill-gem.txt` | `service-dotnet/tests/fixtures/poe2/uncut-skill-gem.txt` | `b71b7e9dfe005011cf88b914748fb499adfe7af63b7f0f0c466e3eb6db91a6bd` |
| `tfx/uncut-spirit-gem.txt` | `service-dotnet/tests/fixtures/poe2/uncut-spirit-gem.txt` | `aedacb8bf535c6cdbd850ccd80c70c84afbacf417905a61b60965ca8760b2ffa` |
| `tfx/uncut-support-gem.txt` | `service-dotnet/tests/fixtures/poe2/uncut-support-gem.txt` | `395f66a7c6ab03f5aba2c3eab67e233337ef3154cbb14c6a02f027bfbd0f9a3d` |
| `tfx/waystone-magic.txt` | `service-dotnet/tests/fixtures/poe2/waystone-magic.txt` | `8f6ea84939bb45153443ce179bac2d0f78bf7a7509a90bdeaa3dbc8e75efed91` |
| `tfx/waystone-normal.txt` | `service-dotnet/tests/fixtures/poe2/waystone-normal.txt` | `73984b53c4c7ae59ce742b4996425466ce383bf2b22a01bee544a0a696bd0cc6` |
| `tfx/waystone-rare-forsaken-path.txt` | `service-dotnet/tests/fixtures/poe2/waystone-rare-forsaken-path.txt` | `f6e479fca4f1f4b44928ff4d9faf26e4defa50afaee720c724706d7af44ee957` |
| `tfx/waystone-rare-insane-expedition.txt` | `service-dotnet/tests/fixtures/poe2/waystone-rare-insane-expedition.txt` | `1d41c3b809aadcd45d5d5eb6a0de3db44aff146e93642b80466280c48c194ee1` |
| `tfx/waystone-rare-unidentified-t1.txt` | `service-dotnet/tests/fixtures/poe2/waystone-rare-unidentified-t1.txt` | `e92d9eac95c890b67dab1def12a63bb80242a9f2e6f0712bc71d05180fe950e1` |
| `tfx/waystone-rare-unidentified.txt` | `service-dotnet/tests/fixtures/poe2/waystone-rare-unidentified.txt` | `147ef8d2c68aa80e17003ad4b47cd162486d609ab443e6ecc34a34a9a46ab48a` |
| `tfx/waystone-rare.txt` | `service-dotnet/tests/fixtures/poe2/waystone-rare.txt` | `d536edd706937486d7c7e7c64d51e881ba0acb4ff71c19bbaf4bf543f9560e5a` |
| `supplement/nightwalker.txt` | the user's in-game copy of 13.12.2026 (PoE2 1.0), line ends LF | `db0e49ac9760671b1e1b4260c308de648b88a00a2652a25b145e7c38a2ac6075` |

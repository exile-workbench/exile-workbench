# Source of the trade2 listing pairs (S12b R26, E-S12b-20)

Recorded on 01.11.2026 by one run through the Exile Workbench daemon's trade-proxy routes (priority
click, so through the bank), league `Forbidden Rites`, the game closed. `src/listing/trade2-item.test.ts`
checks every row below.

## The run (UTC+2)

- 19:47:19 `POST /trade2/search/Forbidden%20Rites`, the own-shop body of S12a (`packages/trade/src/client/own-shop.ts`,
  `ownShopBody`, first page, `sort.price asc`) with `status.option` `securable` (D-S12bP-X1: the proxy sends only
  instant buyout), the account filter on the first `trade.ownAccounts` name: 200, total 40, 40 ids.
- 19:47:19 and 19:47:20, the same search for the second and third own account: 200, total 0 each.
- 19:47:30 to 19:47:31, 4 x `GET /trade2/fetch/<10 ids>?query=<search id>`, ids 1-40: 200 each. The shop ends there.

The fetch rows are read from S3's archive lines `archive/poe2/trade2-fetch/2026-11-01.jsonl` (the record id
below), never from the proxy answer. The item texts are the user's Ctrl+D checks, `price_checks.item_text` of
his store, read from a copy of `state-poe2.db` (the check id below).

## Added 09.12.2026

`threaded-light-woven-focus` (Foci): the same pairing rule run over every price check of a copy of
`state-poe2.db` taken 09.12.2026 and every row of the archive lines `archive/poe2/trade2-fetch/*.jsonl` of
28.10 to 09.12 (league `Forbidden Rites`). Its row is another seller's from a price search (31.10), its text
the user's check of the same unique with the same rolls (02.11). Besides the scrub below, `listing.stash.name`
reads `fixture stash`. Not taken: the one Life Flask match (check 145), whose row carries no quality and
`840` recovery where the text has `+10%` and `924`: the item changed between listing and check.

## Pairing rule (verbatim)

A pair: a listing whose item name, base type and every explicit, implicit and rune mod line equal one stored
item text's, the newest such text. Same physical item, so AC29's equality can hold exactly.

Applied as: same rarity, name and base line; the fetch row's mod descriptions with the `[a|b]` markup read as
`b` equal, as a sorted list, the text's mod lines with the roll ranges `(a-b)` and the `(rune)`-style suffixes
removed. 13 of the 40 listings pair. 27 do not: no check of that item, or lines that differ (other rolls,
hybrid lines split, `Bonded:` rune lines, `— Unscalable Value` text-only notes).

## Scrub (S1 R10, spec S1, E-S12b-20)

Account names read `Seller<N>#<4 digits>`, `lastCharacterName` `Seller<N>Char`, `whisper` `fixture whisper`,
`whisper_token` and `hideout_token` `fixture-token`. No other member is changed. The fetch file is the scrubbed
row as `JSON.stringify` writes it (the archive body holds the fetch answer, one row is cut out of it).
`original sha256` is of the unscrubbed row written the same way, checked when recorded (the original is not in
the repo). `fetch sha256` and `text sha256` are of the committed files, checked by the test. The shape list is
every member path of the row before the scrub with its JSON type (`[]` = an array element).

## Gems and currency items of 13.12.2026

`no-rarity-1-0.ndjson`: 16 `item` objects of 140 PoE2 1.0 listings recorded on 13.12.2026 (league `Conquerors of
Wraeclast`, `trade2/fetch`): cut skill, support and meta gems, a soul core, legacy runes, a Djinn Barya, an Inscribed
Ultimatum and a relic. GGG sends all but the relic with no `rarity`. `id` reads `fixture`, `icon` is empty, and the
description members (`gemTabs`, `secDescrText`, `descrText`, `flavourText`, `bondedMods`, the gem pictures) are cut, for no
search reads them; nothing else is changed. The recording kept no `listing` member, so no seller is in it. Measured the
same day on the live site: plain currency, essences, omens, catalysts, uncut gems and lineage gems have no buyout listing at
all. No 1.0 in-game copy of a soul core, a legacy rune, an Inscribed Ultimatum or a Djinn Barya is recorded (
`../tfx/trial-coin-djinn-barya-*.txt` are older), so the item text of each is written from its row by
`src/listing/plain-item.ts`. Every soul core recorded is a stack of 1, so no row tells whether an ask is for the stack or the piece.
No gem whose level something raised is among the 140: the corrupted one was lowered by a level.

- no-rarity-1-0.ndjson sha256: `d8642a40dfbf623b65ece9f1c7baee9569abab61c568ac41ab0d104379ec04f4`

## The rows of 13.12.2026

`items-1-0.ndjson`: 33 `item` objects of the 1690 PoE2 1.0 listings recorded on 13.12.2026 (league `Conquerors of
Wraeclast`, `trade2/fetch`, every gear class, waystones, tablets and trial coins), as GGG sent them but for `id`, which
reads `fixture`; the recording kept no `listing` member, so no seller is in it. Picked by script (but `longest-walk`, whose price run asks the most searches), the smallest rows that
together hold every class property and every kind of line among the 1690: a hybrid mod, a line summed from two and from
three mods, a negated and a mixed-sign range, a fixed line, crafted, desecrated, fractured, mutated, rune and enchant
lines, an unrevealed modifier, a charm's effect, corrupted, mirrored and unidentified items.

`text` is no in-game copy: no listing of these classes is paired with one. It was written by the writer of a review of the
price check, which that review checked against the pairs below and which `src/listing/` was modelled on: the two are not
independent, so the comparison guards the writer against change and does not prove its reading. What does not rest on a
writer is the other half of the test: each stat id a row searches is one of the row's own `hash` values.
One text was corrected by hand: the unrevealed modifiers of the Ravenous Staff stand under their headers, as
`src/build-input.refusals.test.ts` has them.
sha256 of the file: `900b7f89d3a05e95769edab6263976ecfbe4447dc80e613a333a144c8447332c`.

## Pairs

### kraken-loop-pearl-ring

- archive record: `695cc6a4-fb87-460f-9ca8-42472bea5a0a` row 4
- check id: 129
- scrubbed: `listing.account.name`, `listing.hideout_token`
- original sha256: `7780b133c538c3cc3c88ebfa566e0d69a388fd9f32bb59a7703de43022db44d8`
- fetch sha256: `de3f9e7e471b58f57273c246d7d3e51640a09c46201c84358f7179a82ae44f85`
- text sha256: `41dfc61aafd00f644075a6d97ebe0f29557089f60303b6a3b6398b1a99ff22c2`

```shape
id string
item object
item.baseType string
item.explicitMods array
item.explicitMods[] object
item.explicitMods[].description string
item.explicitMods[].domain string
item.explicitMods[].hash string
item.explicitMods[].mods array
item.explicitMods[].mods[] object
item.explicitMods[].mods[].level number
item.explicitMods[].mods[].magnitudes array
item.explicitMods[].mods[].magnitudes[] object
item.explicitMods[].mods[].magnitudes[].max string
item.explicitMods[].mods[].magnitudes[].min string
item.explicitMods[].mods[].name string
item.explicitMods[].mods[].tier string
item.extended object
item.extended.hashes object
item.extended.hashes.explicit array
item.extended.hashes.explicit[] array
item.extended.hashes.explicit[][] array
item.extended.hashes.explicit[][] string
item.extended.hashes.explicit[][][] number
item.extended.hashes.implicit array
item.extended.hashes.implicit[] array
item.extended.hashes.implicit[][] array
item.extended.hashes.implicit[][] string
item.extended.hashes.implicit[][][] number
item.frameType number
item.frameTypeId string
item.h number
item.icon string
item.id string
item.identified boolean
item.ilvl number
item.implicitMods array
item.implicitMods[] object
item.implicitMods[].description string
item.implicitMods[].domain string
item.implicitMods[].hash string
item.implicitMods[].mods array
item.implicitMods[].mods[] object
item.implicitMods[].mods[].level number
item.implicitMods[].mods[].magnitudes array
item.implicitMods[].mods[].magnitudes[] object
item.implicitMods[].mods[].magnitudes[].max string
item.implicitMods[].mods[].magnitudes[].min string
item.league string
item.name string
item.note string
item.properties array
item.properties[] object
item.properties[].displayMode number
item.properties[].name string
item.properties[].type number
item.properties[].values array
item.rarity string
item.realm string
item.requirements array
item.requirements[] object
item.requirements[].displayMode number
item.requirements[].name string
item.requirements[].type number
item.requirements[].values array
item.requirements[].values[] array
item.requirements[].values[][] number
item.requirements[].values[][] string
item.typeLine string
item.verified boolean
item.w number
listing object
listing.account object
listing.account.current boolean
listing.account.name string
listing.account.online null
listing.fee number
listing.hideout_token string
listing.indexed string
listing.method string
listing.price object
listing.price.amount number
listing.price.currency string
listing.price.type string
listing.stash object
listing.stash.name string
listing.stash.x number
listing.stash.y number
```

### oblivion-gyre-ruby-ring

- archive record: `695cc6a4-fb87-460f-9ca8-42472bea5a0a` row 5
- check id: 135
- scrubbed: `listing.account.name`, `listing.hideout_token`
- original sha256: `e3188490000cb44387934a1031c62c60b0eb6502b563dfc2c7f74d7c9d4b7169`
- fetch sha256: `3e868974ca9e859484ad7f7857715c4259395e29f77f6d825314d1737e572a2f`
- text sha256: `82a1656d768830b0402706e01ad95bcd5003ecd7edf9859a5fe264b0e35a2348`

```shape
id string
item object
item.baseType string
item.explicitMods array
item.explicitMods[] object
item.explicitMods[].description string
item.explicitMods[].domain string
item.explicitMods[].hash string
item.explicitMods[].mods array
item.explicitMods[].mods[] object
item.explicitMods[].mods[].level number
item.explicitMods[].mods[].magnitudes array
item.explicitMods[].mods[].magnitudes[] object
item.explicitMods[].mods[].magnitudes[].max string
item.explicitMods[].mods[].magnitudes[].min string
item.explicitMods[].mods[].name string
item.explicitMods[].mods[].tier string
item.extended object
item.extended.hashes object
item.extended.hashes.explicit array
item.extended.hashes.explicit[] array
item.extended.hashes.explicit[][] array
item.extended.hashes.explicit[][] string
item.extended.hashes.explicit[][][] number
item.extended.hashes.implicit array
item.extended.hashes.implicit[] array
item.extended.hashes.implicit[][] array
item.extended.hashes.implicit[][] string
item.extended.hashes.implicit[][][] number
item.frameType number
item.frameTypeId string
item.h number
item.icon string
item.id string
item.identified boolean
item.ilvl number
item.implicitMods array
item.implicitMods[] object
item.implicitMods[].description string
item.implicitMods[].domain string
item.implicitMods[].hash string
item.implicitMods[].mods array
item.implicitMods[].mods[] object
item.implicitMods[].mods[].level number
item.implicitMods[].mods[].magnitudes array
item.implicitMods[].mods[].magnitudes[] object
item.implicitMods[].mods[].magnitudes[].max string
item.implicitMods[].mods[].magnitudes[].min string
item.league string
item.name string
item.note string
item.properties array
item.properties[] object
item.properties[].displayMode number
item.properties[].name string
item.properties[].type number
item.properties[].values array
item.rarity string
item.realm string
item.requirements array
item.requirements[] object
item.requirements[].displayMode number
item.requirements[].name string
item.requirements[].type number
item.requirements[].values array
item.requirements[].values[] array
item.requirements[].values[][] number
item.requirements[].values[][] string
item.typeLine string
item.verified boolean
item.w number
listing object
listing.account object
listing.account.current boolean
listing.account.name string
listing.account.online null
listing.fee number
listing.hideout_token string
listing.indexed string
listing.method string
listing.price object
listing.price.amount number
listing.price.currency string
listing.price.type string
listing.stash object
listing.stash.name string
listing.stash.x number
listing.stash.y number
```

### cursecarver-acrid-wand

- archive record: `695cc6a4-fb87-460f-9ca8-42472bea5a0a` row 6
- check id: 123
- scrubbed: `listing.account.name`, `listing.hideout_token`
- original sha256: `b98a1edd778695ecbe4f49bba9b0fddb4aab5d17ad3e278cd47ce1f842256609`
- fetch sha256: `69d2ad22a53ec9065cec2880bb0d84775bd87d786c4d0710455c926da2d1f8cd`
- text sha256: `6d6142d82c4aced48da831d9d7241a1683a6a5dd06f1d9a7c6785c0c03ebce7d`

```shape
id string
item object
item.baseType string
item.explicitMods array
item.explicitMods[] object
item.explicitMods[].description string
item.explicitMods[].domain string
item.explicitMods[].hash string
item.explicitMods[].mods array
item.explicitMods[].mods[] object
item.explicitMods[].mods[].magnitudes array
item.explicitMods[].mods[].magnitudes[] object
item.explicitMods[].mods[].magnitudes[].max string
item.explicitMods[].mods[].magnitudes[].min string
item.extended object
item.extended.hashes object
item.extended.hashes.explicit array
item.extended.hashes.explicit[] array
item.extended.hashes.explicit[][] array
item.extended.hashes.explicit[][] string
item.extended.hashes.explicit[][][] number
item.extended.hashes.skill array
item.extended.hashes.skill[] array
item.extended.hashes.skill[][] null
item.extended.hashes.skill[][] string
item.flavourText array
item.flavourText[] string
item.frameType number
item.frameTypeId string
item.grantedSkills array
item.grantedSkills[] object
item.grantedSkills[].displayMode number
item.grantedSkills[].domain string
item.grantedSkills[].hash string
item.grantedSkills[].icon string
item.grantedSkills[].name string
item.grantedSkills[].values array
item.grantedSkills[].values[] array
item.grantedSkills[].values[][] number
item.grantedSkills[].values[][] string
item.h number
item.icon string
item.id string
item.identified boolean
item.ilvl number
item.league string
item.name string
item.note string
item.properties array
item.properties[] object
item.properties[].displayMode number
item.properties[].name string
item.properties[].type number
item.properties[].values array
item.rarity string
item.realm string
item.requirements array
item.requirements[] object
item.requirements[].displayMode number
item.requirements[].name string
item.requirements[].type number
item.requirements[].values array
item.requirements[].values[] array
item.requirements[].values[][] number
item.requirements[].values[][] string
item.socketedItems array
item.socketedItems[] object
item.socketedItems[].baseType string
item.socketedItems[].descrText string
item.socketedItems[].frameType number
item.socketedItems[].frameTypeId string
item.socketedItems[].gemSkill string
item.socketedItems[].gemSockets array
item.socketedItems[].gemSockets[] string
item.socketedItems[].gemTabs array
item.socketedItems[].gemTabs[] object
item.socketedItems[].gemTabs[].name string
item.socketedItems[].gemTabs[].pages array
item.socketedItems[].gemTabs[].pages[] object
item.socketedItems[].gemTabs[].pages[].properties array
item.socketedItems[].gemTabs[].pages[].properties[] object
item.socketedItems[].gemTabs[].pages[].properties[].displayMode number
item.socketedItems[].gemTabs[].pages[].properties[].name string
item.socketedItems[].gemTabs[].pages[].properties[].values array
item.socketedItems[].gemTabs[].pages[].properties[].values[] array
item.socketedItems[].gemTabs[].pages[].properties[].values[][] number
item.socketedItems[].gemTabs[].pages[].properties[].values[][] string
item.socketedItems[].gemTabs[].pages[].skillName string
item.socketedItems[].gemTabs[].pages[].stats array
item.socketedItems[].gemTabs[].pages[].stats[] string
item.socketedItems[].h number
item.socketedItems[].icon string
item.socketedItems[].identified boolean
item.socketedItems[].ilvl number
item.socketedItems[].league string
item.socketedItems[].name string
item.socketedItems[].properties array
item.socketedItems[].properties[] object
item.socketedItems[].properties[].displayMode number
item.socketedItems[].properties[].name string
item.socketedItems[].properties[].type number
item.socketedItems[].properties[].values array
item.socketedItems[].properties[].values[] array
item.socketedItems[].properties[].values[][] number
item.socketedItems[].properties[].values[][] string
item.socketedItems[].realm string
item.socketedItems[].requirements array
item.socketedItems[].requirements[] object
item.socketedItems[].requirements[].displayMode number
item.socketedItems[].requirements[].name string
item.socketedItems[].requirements[].type number
item.socketedItems[].requirements[].values array
item.socketedItems[].requirements[].values[] array
item.socketedItems[].requirements[].values[][] number
item.socketedItems[].requirements[].values[][] string
item.socketedItems[].secDescrText string
item.socketedItems[].socketedItems array
item.socketedItems[].sockets array
item.socketedItems[].sockets[] object
item.socketedItems[].sockets[].group number
item.socketedItems[].sockets[].type string
item.socketedItems[].support boolean
item.socketedItems[].typeLine string
item.socketedItems[].verified boolean
item.socketedItems[].w number
item.sockets array
item.typeLine string
item.verified boolean
item.w number
listing object
listing.account object
listing.account.current boolean
listing.account.name string
listing.account.online null
listing.fee number
listing.hideout_token string
listing.indexed string
listing.method string
listing.price object
listing.price.amount number
listing.price.currency string
listing.price.type string
listing.stash object
listing.stash.name string
listing.stash.x number
listing.stash.y number
```

### rondel-of-fragility-lunar-amulet

- archive record: `695cc6a4-fb87-460f-9ca8-42472bea5a0a` row 8
- check id: 132
- scrubbed: `listing.account.name`, `listing.hideout_token`
- original sha256: `faa138f2f670e02cfe682da575db5f88849686933ff22eea1db7ef6d589cdacf`
- fetch sha256: `d08ee23fb1c1722a730fd2c330b29b877a177fb888278c39b8dff951d42c3298`
- text sha256: `cabf21a90db4e5c190918900be79abc308bc3096117e95c4c024acce75a947f3`

```shape
id string
item object
item.baseType string
item.explicitMods array
item.explicitMods[] object
item.explicitMods[].description string
item.explicitMods[].domain string
item.explicitMods[].hash string
item.explicitMods[].mods array
item.explicitMods[].mods[] object
item.explicitMods[].mods[].magnitudes array
item.explicitMods[].mods[].magnitudes[] object
item.explicitMods[].mods[].magnitudes[].max string
item.explicitMods[].mods[].magnitudes[].min string
item.extended object
item.extended.hashes object
item.extended.hashes.explicit array
item.extended.hashes.explicit[] array
item.extended.hashes.explicit[][] array
item.extended.hashes.explicit[][] string
item.extended.hashes.explicit[][][] number
item.extended.hashes.implicit array
item.extended.hashes.implicit[] array
item.extended.hashes.implicit[][] array
item.extended.hashes.implicit[][] string
item.extended.hashes.implicit[][][] number
item.flavourText array
item.flavourText[] string
item.frameType number
item.frameTypeId string
item.h number
item.icon string
item.id string
item.identified boolean
item.ilvl number
item.implicitMods array
item.implicitMods[] object
item.implicitMods[].description string
item.implicitMods[].domain string
item.implicitMods[].hash string
item.implicitMods[].mods array
item.implicitMods[].mods[] object
item.implicitMods[].mods[].level number
item.implicitMods[].mods[].magnitudes array
item.implicitMods[].mods[].magnitudes[] object
item.implicitMods[].mods[].magnitudes[].max string
item.implicitMods[].mods[].magnitudes[].min string
item.league string
item.name string
item.note string
item.properties array
item.properties[] object
item.properties[].displayMode number
item.properties[].name string
item.properties[].type number
item.properties[].values array
item.rarity string
item.realm string
item.requirements array
item.requirements[] object
item.requirements[].displayMode number
item.requirements[].name string
item.requirements[].type number
item.requirements[].values array
item.requirements[].values[] array
item.requirements[].values[][] number
item.requirements[].values[][] string
item.typeLine string
item.verified boolean
item.w number
listing object
listing.account object
listing.account.current boolean
listing.account.name string
listing.account.online null
listing.fee number
listing.hideout_token string
listing.indexed string
listing.method string
listing.price object
listing.price.amount number
listing.price.currency string
listing.price.type string
listing.stash object
listing.stash.name string
listing.stash.x number
listing.stash.y number
```

### golem-post-bladed-quarterstaff

- archive record: `aac8c662-1d14-4131-8840-2c1c0b0f21c1` row 2
- check id: 116
- scrubbed: `listing.account.name`, `listing.hideout_token`
- original sha256: `17ce7eb1b16064aac9e93bc29ae4d37417e51117e46b1f1deaa8984a263b9738`
- fetch sha256: `8d64ecf25c05a83bad0b386fdff34a477276e4bc72bbdbf4bd6ad77887a9148d`
- text sha256: `2dbff7805e9b27f05617e6204144f5416e4350fcb0ec7c312334a7e2f1a3c7c8`

```shape
id string
item object
item.baseType string
item.explicitMods array
item.explicitMods[] object
item.explicitMods[].description string
item.explicitMods[].domain string
item.explicitMods[].hash string
item.explicitMods[].mods array
item.explicitMods[].mods[] object
item.explicitMods[].mods[].level number
item.explicitMods[].mods[].magnitudes array
item.explicitMods[].mods[].magnitudes[] object
item.explicitMods[].mods[].magnitudes[].max string
item.explicitMods[].mods[].magnitudes[].min string
item.explicitMods[].mods[].name string
item.explicitMods[].mods[].tier string
item.extended object
item.extended.dps number
item.extended.dps_aug boolean
item.extended.edps number
item.extended.hashes object
item.extended.hashes.explicit array
item.extended.hashes.explicit[] array
item.extended.hashes.explicit[][] array
item.extended.hashes.explicit[][] string
item.extended.hashes.explicit[][][] number
item.extended.pdps number
item.extended.pdps_aug boolean
item.frameType number
item.frameTypeId string
item.h number
item.icon string
item.id string
item.identified boolean
item.ilvl number
item.league string
item.name string
item.note string
item.properties array
item.properties[] object
item.properties[].displayMode number
item.properties[].name string
item.properties[].type number
item.properties[].values array
item.properties[].values[] array
item.properties[].values[][] number
item.properties[].values[][] string
item.rarity string
item.realm string
item.requirements array
item.requirements[] object
item.requirements[].displayMode number
item.requirements[].name string
item.requirements[].type number
item.requirements[].values array
item.requirements[].values[] array
item.requirements[].values[][] number
item.requirements[].values[][] string
item.socketedItems array
item.sockets array
item.sockets[] object
item.sockets[].group number
item.sockets[].type string
item.typeLine string
item.verified boolean
item.w number
listing object
listing.account object
listing.account.current boolean
listing.account.name string
listing.account.online null
listing.fee number
listing.hideout_token string
listing.indexed string
listing.method string
listing.price object
listing.price.amount number
listing.price.currency string
listing.price.type string
listing.stash object
listing.stash.name string
listing.stash.x number
listing.stash.y number
```

### hypnotic-clasp-solar-amulet

- archive record: `aac8c662-1d14-4131-8840-2c1c0b0f21c1` row 6
- check id: 120
- scrubbed: `listing.account.name`, `listing.hideout_token`
- original sha256: `d122a8e6e1d1a380bc84c168d75b82d6d960a588da3479a1e879fc8544b0e48d`
- fetch sha256: `4386c23effcc169ad47dc9f3602922bc69071481bf946704fb44ea4cf2f4ad76`
- text sha256: `b3051b72433ed1fc00ec7c5a255edf34e8307156082c3372f951c602128eeea3`

```shape
id string
item object
item.baseType string
item.explicitMods array
item.explicitMods[] object
item.explicitMods[].description string
item.explicitMods[].domain string
item.explicitMods[].hash string
item.explicitMods[].mods array
item.explicitMods[].mods[] object
item.explicitMods[].mods[].level number
item.explicitMods[].mods[].magnitudes array
item.explicitMods[].mods[].magnitudes[] object
item.explicitMods[].mods[].magnitudes[].max string
item.explicitMods[].mods[].magnitudes[].min string
item.explicitMods[].mods[].name string
item.explicitMods[].mods[].tier string
item.extended object
item.extended.hashes object
item.extended.hashes.explicit array
item.extended.hashes.explicit[] array
item.extended.hashes.explicit[][] array
item.extended.hashes.explicit[][] string
item.extended.hashes.explicit[][][] number
item.extended.hashes.implicit array
item.extended.hashes.implicit[] array
item.extended.hashes.implicit[][] array
item.extended.hashes.implicit[][] string
item.extended.hashes.implicit[][][] number
item.frameType number
item.frameTypeId string
item.h number
item.icon string
item.id string
item.identified boolean
item.ilvl number
item.implicitMods array
item.implicitMods[] object
item.implicitMods[].description string
item.implicitMods[].domain string
item.implicitMods[].hash string
item.implicitMods[].mods array
item.implicitMods[].mods[] object
item.implicitMods[].mods[].level number
item.implicitMods[].mods[].magnitudes array
item.implicitMods[].mods[].magnitudes[] object
item.implicitMods[].mods[].magnitudes[].max string
item.implicitMods[].mods[].magnitudes[].min string
item.league string
item.name string
item.note string
item.properties array
item.properties[] object
item.properties[].displayMode number
item.properties[].name string
item.properties[].type number
item.properties[].values array
item.rarity string
item.realm string
item.requirements array
item.requirements[] object
item.requirements[].displayMode number
item.requirements[].name string
item.requirements[].type number
item.requirements[].values array
item.requirements[].values[] array
item.requirements[].values[][] number
item.requirements[].values[][] string
item.typeLine string
item.verified boolean
item.w number
listing object
listing.account object
listing.account.current boolean
listing.account.name string
listing.account.online null
listing.fee number
listing.hideout_token string
listing.indexed string
listing.method string
listing.price object
listing.price.amount number
listing.price.currency string
listing.price.type string
listing.stash object
listing.stash.name string
listing.stash.x number
listing.stash.y number
```

### oblivion-curio-sapphire

- archive record: `aac8c662-1d14-4131-8840-2c1c0b0f21c1` row 7
- check id: 130
- scrubbed: `listing.account.name`, `listing.hideout_token`
- original sha256: `267dd47c3722815bd43b4fe90c1a07e6295d465e5f8e990615fcad69d89650a1`
- fetch sha256: `1d41ffe5438da7a985a646f3e1c58f50919bf9cb5a448f5e57cf1d5ea1124b97`
- text sha256: `3672bf0072c05c25dd283b4e940c3e69d58259dee3e7d496a7c919b8c0ae1107`

```shape
id string
item object
item.baseType string
item.descrText string
item.explicitMods array
item.explicitMods[] object
item.explicitMods[].description string
item.explicitMods[].domain string
item.explicitMods[].hash string
item.explicitMods[].mods array
item.explicitMods[].mods[] object
item.explicitMods[].mods[].magnitudes array
item.explicitMods[].mods[].magnitudes[] object
item.explicitMods[].mods[].magnitudes[].max string
item.explicitMods[].mods[].magnitudes[].min string
item.explicitMods[].mods[].name string
item.explicitMods[].mods[].tier string
item.extended object
item.extended.hashes object
item.extended.hashes.explicit array
item.extended.hashes.explicit[] array
item.extended.hashes.explicit[][] array
item.extended.hashes.explicit[][] string
item.extended.hashes.explicit[][][] number
item.frameType number
item.frameTypeId string
item.h number
item.icon string
item.id string
item.identified boolean
item.ilvl number
item.league string
item.name string
item.note string
item.properties array
item.properties[] object
item.properties[].displayMode number
item.properties[].name string
item.properties[].type number
item.properties[].values array
item.rarity string
item.realm string
item.typeLine string
item.verified boolean
item.w number
listing object
listing.account object
listing.account.current boolean
listing.account.name string
listing.account.online null
listing.fee number
listing.hideout_token string
listing.indexed string
listing.method string
listing.price object
listing.price.amount number
listing.price.currency string
listing.price.type string
listing.stash object
listing.stash.name string
listing.stash.x number
listing.stash.y number
```

### utility-belt

- archive record: `aac8c662-1d14-4131-8840-2c1c0b0f21c1` row 9
- check id: 133
- scrubbed: `listing.account.name`, `listing.hideout_token`
- original sha256: `aa7a8de8c0f6f22b6b116979848bc8cdc86f9066e2247da252067f30581c3f49`
- fetch sha256: `ee731ee724626773f738eb76421d69c7bcf5cecc436f6c87b125ace08cc0def1`
- text sha256: `89ed79fd9a88a1ea3784fe75a8660d51043a47491fa5bcc5c2f8ce5846b411d5`

```shape
id string
item object
item.baseType string
item.extended object
item.extended.hashes object
item.extended.hashes.implicit array
item.extended.hashes.implicit[] array
item.extended.hashes.implicit[][] array
item.extended.hashes.implicit[][] string
item.extended.hashes.implicit[][][] number
item.frameType number
item.frameTypeId string
item.h number
item.icon string
item.id string
item.identified boolean
item.ilvl number
item.implicitMods array
item.implicitMods[] object
item.implicitMods[].description string
item.implicitMods[].domain string
item.implicitMods[].hash string
item.implicitMods[].mods array
item.implicitMods[].mods[] object
item.implicitMods[].mods[].level number
item.implicitMods[].mods[].magnitudes array
item.implicitMods[].mods[].magnitudes[] object
item.implicitMods[].mods[].magnitudes[].max string
item.implicitMods[].mods[].magnitudes[].min string
item.league string
item.name string
item.note string
item.properties array
item.properties[] object
item.properties[].displayMode number
item.properties[].name string
item.properties[].type number
item.properties[].values array
item.rarity string
item.realm string
item.requirements array
item.requirements[] object
item.requirements[].displayMode number
item.requirements[].name string
item.requirements[].type number
item.requirements[].values array
item.requirements[].values[] array
item.requirements[].values[][] number
item.requirements[].values[][] string
item.typeLine string
item.verified boolean
item.w number
listing object
listing.account object
listing.account.current boolean
listing.account.name string
listing.account.online null
listing.fee number
listing.hideout_token string
listing.indexed string
listing.method string
listing.price object
listing.price.amount number
listing.price.currency string
listing.price.type string
listing.stash object
listing.stash.name string
listing.stash.x number
listing.stash.y number
```

### storm-trap-utility-belt

- archive record: `f28bc334-49d2-48ae-b4d7-57f2fb15eec9` row 0
- check id: 126
- scrubbed: `listing.account.name`, `listing.hideout_token`
- original sha256: `4972aa804a43a83977495c77b4661de1703c3fbf7b51075a5c545eba0c8c398c`
- fetch sha256: `0fbe736f903d39d74eb604e4210bbd9b1479d39cfbe96e9704239d108bd03397`
- text sha256: `11ad47594ff9850d410cea63cb5e4658319e6b7d17c0c66ac0dfa1faa70d431a`

```shape
id string
item object
item.baseType string
item.explicitMods array
item.explicitMods[] object
item.explicitMods[].description string
item.explicitMods[].domain string
item.explicitMods[].hash string
item.explicitMods[].mods array
item.explicitMods[].mods[] object
item.explicitMods[].mods[].level number
item.explicitMods[].mods[].magnitudes array
item.explicitMods[].mods[].magnitudes[] object
item.explicitMods[].mods[].magnitudes[].max string
item.explicitMods[].mods[].magnitudes[].min string
item.explicitMods[].mods[].name string
item.explicitMods[].mods[].tier string
item.extended object
item.extended.hashes object
item.extended.hashes.explicit array
item.extended.hashes.explicit[] array
item.extended.hashes.explicit[][] array
item.extended.hashes.explicit[][] string
item.extended.hashes.explicit[][][] number
item.extended.hashes.implicit array
item.extended.hashes.implicit[] array
item.extended.hashes.implicit[][] array
item.extended.hashes.implicit[][] string
item.extended.hashes.implicit[][][] number
item.frameType number
item.frameTypeId string
item.h number
item.icon string
item.id string
item.identified boolean
item.ilvl number
item.implicitMods array
item.implicitMods[] object
item.implicitMods[].description string
item.implicitMods[].domain string
item.implicitMods[].hash string
item.implicitMods[].mods array
item.implicitMods[].mods[] object
item.implicitMods[].mods[].level number
item.implicitMods[].mods[].magnitudes array
item.implicitMods[].mods[].magnitudes[] object
item.implicitMods[].mods[].magnitudes[].max string
item.implicitMods[].mods[].magnitudes[].min string
item.league string
item.name string
item.note string
item.properties array
item.properties[] object
item.properties[].displayMode number
item.properties[].name string
item.properties[].type number
item.properties[].values array
item.rarity string
item.realm string
item.requirements array
item.requirements[] object
item.requirements[].displayMode number
item.requirements[].name string
item.requirements[].type number
item.requirements[].values array
item.requirements[].values[] array
item.requirements[].values[][] number
item.requirements[].values[][] string
item.typeLine string
item.verified boolean
item.w number
listing object
listing.account object
listing.account.current boolean
listing.account.name string
listing.account.online null
listing.fee number
listing.hideout_token string
listing.indexed string
listing.method string
listing.price object
listing.price.amount number
listing.price.currency string
listing.price.type string
listing.stash object
listing.stash.name string
listing.stash.x number
listing.stash.y number
```

### cataclysm-wisdom-sapphire

- archive record: `f28bc334-49d2-48ae-b4d7-57f2fb15eec9` row 1
- check id: 108
- scrubbed: `listing.account.name`, `listing.hideout_token`
- original sha256: `39e33173b63b555e7213d46ef28c72a32dfdc4a5d7d29a8a1bebfccead0a595a`
- fetch sha256: `a706b8a976ec12beed73ef589efb37b186365ba7fa673f4a599e847606288308`
- text sha256: `a35a77c2515932192a548be838b423a52661d7e470f078181df7c8144bcd7a1a`

```shape
id string
item object
item.baseType string
item.descrText string
item.explicitMods array
item.explicitMods[] object
item.explicitMods[].description string
item.explicitMods[].domain string
item.explicitMods[].hash string
item.explicitMods[].mods array
item.explicitMods[].mods[] object
item.explicitMods[].mods[].magnitudes array
item.explicitMods[].mods[].magnitudes[] object
item.explicitMods[].mods[].magnitudes[].max string
item.explicitMods[].mods[].magnitudes[].min string
item.explicitMods[].mods[].name string
item.explicitMods[].mods[].tier string
item.extended object
item.extended.hashes object
item.extended.hashes.explicit array
item.extended.hashes.explicit[] array
item.extended.hashes.explicit[][] array
item.extended.hashes.explicit[][] string
item.extended.hashes.explicit[][][] number
item.frameType number
item.frameTypeId string
item.h number
item.icon string
item.id string
item.identified boolean
item.ilvl number
item.league string
item.name string
item.note string
item.properties array
item.properties[] object
item.properties[].displayMode number
item.properties[].name string
item.properties[].type number
item.properties[].values array
item.rarity string
item.realm string
item.typeLine string
item.verified boolean
item.w number
listing object
listing.account object
listing.account.current boolean
listing.account.name string
listing.account.online null
listing.fee number
listing.hideout_token string
listing.indexed string
listing.method string
listing.price object
listing.price.amount number
listing.price.currency string
listing.price.type string
listing.stash object
listing.stash.name string
listing.stash.x number
listing.stash.y number
```

### armageddon-cord-utility-belt

- archive record: `f28bc334-49d2-48ae-b4d7-57f2fb15eec9` row 9
- check id: 142
- scrubbed: `listing.account.name`, `listing.hideout_token`
- original sha256: `9977be247390a4332dd34ef0e523f58753939820d3bbf5be72dfd60ff3f33d97`
- fetch sha256: `0608c307b195ac09451a48f80eb4180903649aeeb87b5cec8735a27265026822`
- text sha256: `97b622f78976c43515c360ff783fc51c6336796348274fd1f10c8034a83a2c4e`

```shape
id string
item object
item.baseType string
item.explicitMods array
item.explicitMods[] object
item.explicitMods[].description string
item.explicitMods[].domain string
item.explicitMods[].hash string
item.explicitMods[].mods array
item.explicitMods[].mods[] object
item.explicitMods[].mods[].level number
item.explicitMods[].mods[].magnitudes array
item.explicitMods[].mods[].magnitudes[] object
item.explicitMods[].mods[].magnitudes[].max string
item.explicitMods[].mods[].magnitudes[].min string
item.explicitMods[].mods[].name string
item.explicitMods[].mods[].tier string
item.extended object
item.extended.hashes object
item.extended.hashes.explicit array
item.extended.hashes.explicit[] array
item.extended.hashes.explicit[][] array
item.extended.hashes.explicit[][] string
item.extended.hashes.explicit[][][] number
item.extended.hashes.implicit array
item.extended.hashes.implicit[] array
item.extended.hashes.implicit[][] array
item.extended.hashes.implicit[][] string
item.extended.hashes.implicit[][][] number
item.frameType number
item.frameTypeId string
item.h number
item.icon string
item.id string
item.identified boolean
item.ilvl number
item.implicitMods array
item.implicitMods[] object
item.implicitMods[].description string
item.implicitMods[].domain string
item.implicitMods[].hash string
item.implicitMods[].mods array
item.implicitMods[].mods[] object
item.implicitMods[].mods[].level number
item.implicitMods[].mods[].magnitudes array
item.implicitMods[].mods[].magnitudes[] object
item.implicitMods[].mods[].magnitudes[].max string
item.implicitMods[].mods[].magnitudes[].min string
item.league string
item.name string
item.note string
item.properties array
item.properties[] object
item.properties[].displayMode number
item.properties[].name string
item.properties[].type number
item.properties[].values array
item.rarity string
item.realm string
item.requirements array
item.requirements[] object
item.requirements[].displayMode number
item.requirements[].name string
item.requirements[].type number
item.requirements[].values array
item.requirements[].values[] array
item.requirements[].values[][] number
item.requirements[].values[][] string
item.typeLine string
item.verified boolean
item.w number
listing object
listing.account object
listing.account.current boolean
listing.account.name string
listing.account.online null
listing.fee number
listing.hideout_token string
listing.indexed string
listing.method string
listing.price object
listing.price.amount number
listing.price.currency string
listing.price.type string
listing.stash object
listing.stash.name string
listing.stash.x number
listing.stash.y number
```

### lost-order-fury-talisman

- archive record: `7b9fc536-a0f0-4bd9-97ba-f909623a365c` row 2
- check id: 127
- scrubbed: `listing.account.name`, `listing.hideout_token`
- original sha256: `f11d704e9aaf0e35f4b7f6829c7269b79d30f5eb423199c321ca3f1d00234756`
- fetch sha256: `cc9d1b15866808d350735812fd44d513e71c82899c94598d273d5b4fd0f35659`
- text sha256: `d4f5eb4e9e9750e3f3849f15a97c1e777caf54d74261801b36e9d07e5909a5a2`

```shape
id string
item object
item.baseType string
item.explicitMods array
item.explicitMods[] object
item.explicitMods[].description string
item.explicitMods[].domain string
item.explicitMods[].hash string
item.explicitMods[].mods array
item.explicitMods[].mods[] object
item.explicitMods[].mods[].level number
item.explicitMods[].mods[].magnitudes array
item.explicitMods[].mods[].magnitudes[] object
item.explicitMods[].mods[].magnitudes[].max string
item.explicitMods[].mods[].magnitudes[].min string
item.explicitMods[].mods[].name string
item.explicitMods[].mods[].tier string
item.extended object
item.extended.dps number
item.extended.dps_aug boolean
item.extended.edps number
item.extended.hashes object
item.extended.hashes.explicit array
item.extended.hashes.explicit[] array
item.extended.hashes.explicit[][] array
item.extended.hashes.explicit[][] string
item.extended.hashes.explicit[][][] number
item.extended.hashes.implicit array
item.extended.hashes.implicit[] array
item.extended.hashes.implicit[][] array
item.extended.hashes.implicit[][] string
item.extended.hashes.implicit[][][] number
item.extended.pdps number
item.extended.pdps_aug boolean
item.frameType number
item.frameTypeId string
item.h number
item.icon string
item.id string
item.identified boolean
item.ilvl number
item.implicitMods array
item.implicitMods[] object
item.implicitMods[].description string
item.implicitMods[].domain string
item.implicitMods[].hash string
item.implicitMods[].mods array
item.implicitMods[].mods[] object
item.implicitMods[].mods[].magnitudes array
item.implicitMods[].mods[].magnitudes[] object
item.implicitMods[].mods[].magnitudes[].max string
item.implicitMods[].mods[].magnitudes[].min string
item.league string
item.name string
item.note string
item.properties array
item.properties[] object
item.properties[].displayMode number
item.properties[].name string
item.properties[].type number
item.properties[].values array
item.properties[].values[] array
item.properties[].values[][] number
item.properties[].values[][] string
item.rarity string
item.realm string
item.requirements array
item.requirements[] object
item.requirements[].displayMode number
item.requirements[].name string
item.requirements[].type number
item.requirements[].values array
item.requirements[].values[] array
item.requirements[].values[][] number
item.requirements[].values[][] string
item.typeLine string
item.verified boolean
item.w number
listing object
listing.account object
listing.account.current boolean
listing.account.name string
listing.account.online null
listing.fee number
listing.hideout_token string
listing.indexed string
listing.method string
listing.price object
listing.price.amount number
listing.price.currency string
listing.price.type string
listing.stash object
listing.stash.name string
listing.stash.x number
listing.stash.y number
```

### nazir-s-judgement-runeforged-steelpoint-quarterstaff

- archive record: `7b9fc536-a0f0-4bd9-97ba-f909623a365c` row 9
- check id: 124
- scrubbed: `listing.account.name`, `listing.hideout_token`
- original sha256: `997111f53edc5474531afac1d9280b281a4083594108a13c917610b6467f5bbb`
- fetch sha256: `ef6bd8281dd773f8728a388943b4673a788a7e2f5d241fb7b69a17eb6e3ba678`
- text sha256: `f9b0233b01f25ab2bcf9f042401ffa134f056952e89bc0535d801d8155815a55`

```shape
id string
item object
item.baseType string
item.explicitMods array
item.explicitMods[] object
item.explicitMods[].description string
item.explicitMods[].domain string
item.explicitMods[].hash string
item.explicitMods[].mods array
item.explicitMods[].mods[] object
item.explicitMods[].mods[].magnitudes array
item.explicitMods[].mods[].magnitudes[] object
item.explicitMods[].mods[].magnitudes[].max string
item.explicitMods[].mods[].magnitudes[].min string
item.extended object
item.extended.dps number
item.extended.dps_aug boolean
item.extended.edps number
item.extended.hashes object
item.extended.hashes.explicit array
item.extended.hashes.explicit[] array
item.extended.hashes.explicit[][] array
item.extended.hashes.explicit[][] string
item.extended.hashes.explicit[][][] number
item.extended.pdps number
item.extended.pdps_aug boolean
item.flavourText array
item.flavourText[] string
item.frameType number
item.frameTypeId string
item.h number
item.icon string
item.id string
item.identified boolean
item.ilvl number
item.league string
item.name string
item.note string
item.properties array
item.properties[] object
item.properties[].displayMode number
item.properties[].name string
item.properties[].type number
item.properties[].values array
item.properties[].values[] array
item.properties[].values[][] number
item.properties[].values[][] string
item.rarity string
item.realm string
item.requirements array
item.requirements[] object
item.requirements[].displayMode number
item.requirements[].name string
item.requirements[].type number
item.requirements[].values array
item.requirements[].values[] array
item.requirements[].values[][] number
item.requirements[].values[][] string
item.typeLine string
item.verified boolean
item.w number
listing object
listing.account object
listing.account.current boolean
listing.account.name string
listing.account.online null
listing.fee number
listing.hideout_token string
listing.indexed string
listing.method string
listing.price object
listing.price.amount number
listing.price.currency string
listing.price.type string
listing.stash object
listing.stash.name string
listing.stash.x number
listing.stash.y number
```

### threaded-light-woven-focus

- archive record: `d9a9791f-0528-40c6-a0a8-5280ea3b789d` row 2
- check id: 218
- scrubbed: `listing.account.name`, `listing.hideout_token`, `listing.stash.name`
- original sha256: `0967820abd9f86b9074528db2b7845edd835164035a1e23752f362c817a489fb`
- fetch sha256: `2f68b53713ed68058eb9042f9a7991eca5c75dffff42110c9fff539872619dbf`
- text sha256: `64f273d7a25433c78f5faca69e1d8a85360fc875cd52e01ee234a784995d03af`

```shape
id string
item object
item.baseType string
item.explicitMods array
item.explicitMods[] object
item.explicitMods[].description string
item.explicitMods[].domain string
item.explicitMods[].hash string
item.explicitMods[].mods array
item.explicitMods[].mods[] object
item.explicitMods[].mods[].magnitudes array
item.explicitMods[].mods[].magnitudes[] object
item.explicitMods[].mods[].magnitudes[].max string
item.explicitMods[].mods[].magnitudes[].min string
item.extended object
item.extended.es number
item.extended.es_aug boolean
item.extended.hashes object
item.extended.hashes.explicit array
item.extended.hashes.explicit[] array
item.extended.hashes.explicit[][] array
item.extended.hashes.explicit[][] string
item.extended.hashes.explicit[][][] number
item.flavourText array
item.flavourText[] string
item.frameType number
item.frameTypeId string
item.h number
item.icon string
item.id string
item.identified boolean
item.ilvl number
item.league string
item.name string
item.note string
item.properties array
item.properties[] object
item.properties[].displayMode number
item.properties[].name string
item.properties[].type number
item.properties[].values array
item.properties[].values[] array
item.properties[].values[][] number
item.properties[].values[][] string
item.rarity string
item.realm string
item.requirements array
item.requirements[] object
item.requirements[].displayMode number
item.requirements[].name string
item.requirements[].type number
item.requirements[].values array
item.requirements[].values[] array
item.requirements[].values[][] number
item.requirements[].values[][] string
item.typeLine string
item.verified boolean
item.w number
listing object
listing.account object
listing.account.name string
listing.account.online null
listing.fee number
listing.hideout_token string
listing.indexed string
listing.method string
listing.price object
listing.price.amount number
listing.price.currency string
listing.price.type string
listing.stash object
listing.stash.name string
listing.stash.x number
listing.stash.y number
```

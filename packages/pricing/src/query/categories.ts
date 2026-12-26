// The item category's trade id (S4 R4): the 33-row table of `Poe2TradeRequest.cs:31-66`, keyed by the parser's
// category strings (`Poe2ItemCategory.cs`), mirroring EE2 `pathofexile-trade.ts:35-87`; plus `Targe` (EE2 df4fc932,
// items.ndjson `craftable.category` "Targe" since aa52f640), `CrestShield` (the data's spelling, EE2 enum too since
// 66029a3d) and `TrapTool` (EE2's `Trap`, spelled so since 275b5aa1; `pathofexile-trade.ts:67`). Since EE2 66029a3d the shield kinds have ids of their own:
// the data's "Shield" is the tower shield (`armour.towershield`), `armour.targe`, `armour.crestshield`.

export const CATEGORY_TO_TRADE_ID = {
  Amulet: 'accessory.amulet',
  Belt: 'accessory.belt',
  'Body Armour': 'armour.chest',
  Boots: 'armour.boots',
  Bow: 'weapon.bow',
  Claw: 'weapon.claw',
  Dagger: 'weapon.dagger',
  Gloves: 'armour.gloves',
  Helmet: 'armour.helmet',
  'One Hand Axe': 'weapon.oneaxe',
  'One Hand Mace': 'weapon.onemace',
  'One Hand Sword': 'weapon.onesword',
  Ring: 'accessory.ring',
  Sceptre: 'weapon.sceptre',
  Shield: 'armour.towershield',
  Staff: 'weapon.staff',
  'Two Hand Axe': 'weapon.twoaxe',
  'Two Hand Mace': 'weapon.twomace',
  'Two Hand Sword': 'weapon.twosword',
  Wand: 'weapon.wand',
  Warstaff: 'weapon.warstaff',
  Crossbow: 'weapon.crossbow',
  Focus: 'armour.focus',
  Spear: 'weapon.spear',
  Flail: 'weapon.flail',
  Buckler: 'armour.buckler',
  Targe: 'armour.targe',
  CrestShield: 'armour.crestshield',
  Talisman: 'weapon.talisman',
  TrapTool: 'weapon.trap',
  Jewel: 'jewel',
  Quiver: 'armour.quiver',
  Flask: 'flask',
  Charm: 'flask.charm',
  Map: 'map',
  TowerAugment: 'map.tablet',
} as const;

/** The trade id of a category, null for a category the table does not name (an inherited key included). */
export const categoryTradeId = (category: string): string | null =>
  new Map<string, string>(Object.entries(CATEGORY_TO_TRADE_ID)).get(category) ?? null;

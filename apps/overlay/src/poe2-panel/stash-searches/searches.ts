// The ready stash searches of the PoE2 overlay (S6 R48): the texts a click pastes into the game's search box.
// The box's rules, read on 23.12.2026 in the source of poe2.re (github.com/veiset/poe.re 71382c0e, `poe2/src/pages`), not
// pressed in the game: a term matches when one line of the item's copied text (its Item Class and Rarity lines too)
// fits it as a regex in any case; quotes keep a term with spaces whole; terms side by side must all match; a term that
// opens with `!` must match nowhere, each side of its `|` included. At most 250 characters: the PoE2 0.5.0 patch notes,
// pathofexile.com/forum/view-thread/3932540 (guides that say 50 are older).

export type StashSearch = { readonly name: string; readonly text: string };

/** What the box takes (the patch notes above). */
export const SEARCH_BOX_LENGTH = 250;

export const WAYSTONE = String.raw`"Waystone \(Tier"`;

// Deadly to any build, not to one: the modifiers Maxroll's waystone guide filters out for everyone (less recovery, lower
// maximum resistances) and the ones vhpg.com's 1.0 list (20.12.2026) calls risky for the player's life (critical hits,
// penetration, extra projectiles), with the desecrated one that stops the player's damage.
const DEADLY =
  'less Recovery Rate of Life|maximum Player Resistances|increased Critical Hit|Damage Penetrates|additional Projectiles|deal no damage';

/** The fallbacks of the two searches that follow his build (S6 R53, `deadly-search.ts`): while such an entry stands as offered, his own list takes its place. */
export const DEADLY_SEARCH = {
  name: 'Deadly mods: avoid',
  text: `${WAYSTONE} "${DEADLY}"`,
} as const satisfies StashSearch;
export const NO_DEADLY_SEARCH = {
  name: 'No deadly mods',
  text: `${WAYSTONE} "!Unidentified|${DEADLY}"`,
} as const satisfies StashSearch;

export const WAYSTONE_SEARCHES = [
  { name: 'Waystones T15-16', text: String.raw`"Waystone \(Tier 1[56]\)"` },
  { name: 'Waystones T11-14', text: String.raw`"Waystone \(Tier 1[1-4]\)"` },
  { name: 'Waystones T1-10', text: String.raw`"Waystone \(Tier ([1-9]|10)\)"` },
  DEADLY_SEARCH,
  NO_DEADLY_SEARCH,
  { name: 'Pack size 20%+', text: String.raw`${WAYSTONE} "Pack Size: \+([2-9]\d|\d\d\d)%"` },
  { name: 'Item rarity 40%+', text: String.raw`${WAYSTONE} "Item Rarity: \+([4-9]\d|\d\d\d)%"` },
  {
    name: 'Monster effectiveness 25%+',
    text: String.raw`${WAYSTONE} "Monster Effectiveness: \+(2[5-9]|[3-9]\d|\d\d\d)%"`,
  },
  {
    name: 'Waystone drop chance 90%+',
    text: String.raw`${WAYSTONE} "Waystone Drop Chance: \+(9\d|\d\d\d)%"`,
  },
  { name: 'Normal: to craft', text: `${WAYSTONE} "Rarity: Normal"` },
  { name: 'Unidentified', text: `${WAYSTONE} "Unidentified"` },
  { name: 'Corrupted', text: `${WAYSTONE} "Corrupted"` },
] as const satisfies readonly StashSearch[];

// Runes, soul cores and idols share one item class: `Augment` in 1.0, `Socketable` in older copies.
const AUGMENT = '"Class: (Augment|Socketable)"';

export const SORTING_SEARCHES = [
  // Many 1.0 runes do not say "rune" (Legacy of ..., Carved ...), so the entry is the class without its other families.
  { name: 'Runes', text: `${AUGMENT} "!Soul Core of|'s Thesis$|Idol of| Idol$|'s Gaze$"` },
  {
    name: 'Runes: Greater, Perfect',
    text: `${AUGMENT} "(Greater|Perfect) ([a-z]+ Rune|Rune of)"`,
  },
  { name: 'Runes: Lesser', text: `${AUGMENT} "Lesser [a-z]+ Rune"` },
  { name: 'Soul cores', text: `${AUGMENT} "Soul Core of|'s Thesis$"` },
  { name: 'Idols', text: `${AUGMENT} "Idol of| Idol$"` },
  { name: 'Omens', text: '"Class: Omen"' },
  { name: 'Omens: Sinistral, Dextral', text: '"Omen of (Sinistral|Dextral)"' },
  { name: 'Uncut gems: all', text: '"Uncut (Skill|Spirit|Support) Gem"' },
  { name: 'Uncut skill gems', text: '"Uncut Skill Gem"' },
  { name: 'Uncut spirit gems', text: '"Uncut Spirit Gem"' },
  { name: 'Uncut support gems', text: '"Uncut Support Gem"' },
  {
    name: 'Uncut skill, spirit 19-20',
    text: String.raw`"Uncut (Skill|Spirit) Gem \(Level (19|20)\)"`,
  },
] as const satisfies readonly StashSearch[];

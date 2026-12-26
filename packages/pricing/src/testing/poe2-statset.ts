// Test support (S4 AC46, spec "Fixture tests"): a PoE2 stat set of the same shape as the rung 0 of a game-neutral
// synthetic case of `full-ladder.json`. The old run parsed PoE1 item text, so each case's shape is read off its
// rung-0 body and its tape: the same count, the same identity flags, the same droppable stats and the same rolls,
// so the same bounds move or stay under the dial (R13, R14). The stat text is PoE2's own and is never compared.
import type { PseudoTables } from '../oracle/pseudo-tables.ts';
import type { StatFilter } from '../types.ts';

/**
 * One rung-0 stat. `drop`: a droppable explicit. `implicit`: an identity by its `implicit.` id (R8). `gem`: an
 * identity `explicit.` skill-level line. `enchant-gem`: the same line as an `enchant.` id (labelled `(enchant)` in
 * floor mode, R20). `ids` > 1 is a count group (R4). `option` is an option value with no roll.
 */
type StatShape = {
  readonly role: 'drop' | 'implicit' | 'gem' | 'enchant-gem';
  readonly min: number | null;
  readonly max?: number;
  readonly option?: number;
  readonly ids?: number;
  /** S13 (the oracle cases): the stat's one trade id, kept from the old case where its domain is PoE2's too. */
  readonly id?: string;
  /** The stat ref, where the drop class (R9) of the old line orders the drop. */
  readonly ref?: string;
};

const drop = (min: number | null, more: Omit<StatShape, 'role' | 'min'> = {}): StatShape => ({
  role: 'drop',
  min,
  ...more,
});
// S13 R29: the old weapon's DPS lines are `item.` weapon filters the oracle's fill never takes.
const pdps = (min: number): StatShape => drop(min, { id: 'item.physical_dps' });
const tdps = (min: number): StatShape => drop(min, { id: 'item.total_dps' });
// The old ids an oracle case's fill or vote reads, kept: the vote's tie break reads their code units (R35).
const explicitOf = (hash: string, min: number, ref?: string): StatShape =>
  drop(min, { id: `explicit.stat_${hash}`, ...(ref === undefined ? {} : { ref }) });
/**
 * S13 R39: a PoE1 pseudo total of an oracle case as a PoE2 pseudo id EE2's live rules fold, read through
 * `oraclePseudoTables`. The vote reads no total (every oracle listing of these cases has no item), only the id.
 */
const pseudoOf = (id: string, min: number, ref = `+# ${id}`): StatShape =>
  drop(min, { id: `pseudo.${id}`, ref });
const implicit = (min: number, ids = 1): StatShape => ({ role: 'implicit', min, ids });
const gem = (min: number): StatShape => ({ role: 'gem', min });
const enchantGem = (min: number): StatShape => ({ role: 'enchant-gem', min });

// The weapon of the anchor, identity and floor cases: Physical DPS 146 and the critical multiplier 32 droppable, the
// accuracy implicit 40 and the two Shaper lines 5 and 7 identity (the old tape relaxes and floors exactly those three).
// The influence filter is no mod on the old tape (`mods` 5) and has no bound: it has no PoE2 twin here.
const WEAPON = [pdps(146), drop(32), implicit(40), implicit(5), implicit(7)] as const;

// The boots: total elemental resistance 76, chaos resistance 29, life 93, movement speed 30, all droppable.
const BOOTS = [drop(76), drop(29), drop(93), drop(30)] as const;

// The gem amulet: energy shield 19, cast speed 21, cold damage 26 and the crafted attack and cast speed 7 droppable;
// the enchanted, the explicit and the physical skill levels at 1 identity, and in the floor case the 2-id implicit
// block count group at 6.
const GEM_AMULET = [drop(19), drop(21), drop(26), enchantGem(1), gem(1), gem(1), drop(7)] as const;

// The helmet: elemental resistance 20, dexterity 17, life 119, burning damage 33, socketed AoE gems 1 and area 10
// droppable; the support-gem implicit at -2 (a negated roll), the skill-gem implicit at 2 and three identity
// explicits at 20, 24 and 20.
const HELMET = [
  drop(20),
  drop(17),
  drop(119),
  drop(33),
  implicit(-2),
  implicit(2),
  implicit(20),
  implicit(24),
  drop(1),
  drop(10),
  implicit(20),
] as const;

// S13: the PoE1 pseudo totals of the oracle cases as PoE2 pseudo ids EE2 folds (the global critical multiplier's
// PoE2 rule is commented out in EE2, the leech total has none).
const CRIT_TOTAL = 'pseudo_total_life';
const LEECH_TOTAL = 'pseudo_total_elemental_resistance';
const ORACLE_PSEUDO_IDS = [CRIT_TOTAL, LEECH_TOTAL] as const;

// The two-hand sword of the oracle cases: Physical DPS 206 and Total DPS 214 weapon filters, the critical multiplier
// 25, life per kill 37, accuracy 11 and Light Radius 5 (a utility line, class 4: the drop's head), all droppable.
const ORACLE_WEAPON = [
  pdps(206),
  tdps(214),
  pseudoOf(CRIT_TOTAL, 25),
  explicitOf('3695891184', 37),
  explicitOf('624954515', 11),
  explicitOf('1263695895', 5, '#% increased Light Radius'),
] as const;

// The unique helmet: Strength 7, Intelligence 9, Dexterity 11 and Armour 139, all class 5 in input order.
const ORACLE_HELMET = [
  explicitOf('734614379', 7),
  explicitOf('656461285', 9),
  explicitOf('4139681126', 11),
  explicitOf('1062208444', 139),
] as const;

// The bow: Total DPS 462 and the Elemental DPS 327 weapon filter, as Physical DPS (PoE2's elemental DPS filter takes an
// element option the old line has no twin of), the critical multiplier 23 and the leech 2.14.
const ORACLE_BOW = [
  tdps(462),
  pdps(327),
  pseudoOf(CRIT_TOTAL, 23),
  pseudoOf(LEECH_TOTAL, 2.14),
] as const;

// The boots: total elemental resistance 76, chaos resistance 29 (class 0: the head) and movement speed 30.
const ORACLE_BOOTS = [
  drop(76),
  pseudoOf('pseudo_total_chaos_resistance', 29, '+#% total to Chaos Resistance'),
  drop(30),
] as const;

const SHAPES = {
  'quorum-stops-the-ladder': BOOTS,
  'anchor-applied': WEAPON,
  'anchor-taken-not-applied': WEAPON,
  'anchor-page-will-not-fetch': WEAPON,
  'anchor-applies-over-a-stale-band': WEAPON,
  'anchor-on-1-ask-demotes-the-check': WEAPON,
  'anchor-on-2-asks-demotes-the-check': WEAPON,
  'anchor-on-3-asks-is-the-headline': WEAPON,
  'anchor-on-2-strangers-and-an-own-ask-demotes-the-check': WEAPON,
  'identity-relaxed-one-per-search': WEAPON,
  'identity-relaxed-all-at-once': WEAPON,
  'gem-mods-at-zero-buy-no-presence-rung': GEM_AMULET,
  'floor-best-subset-wins-past-five-searches': WEAPON,
  'floor-subset-page-will-not-fetch': WEAPON,
  'floor-presence-only-fallback-prices': WEAPON,
  'floor-sweep-and-fallback-price-nothing': WEAPON,
  'floor-sweep-reserves-the-fallback-search': HELMET,
  'gem-level-mods-end-in-a-floor': [...GEM_AMULET, implicit(6, 2)],
  'swap-refused-on-a-presence-only-rung': WEAPON,
  // A cluster jewel: a max-only line (max 5), an option line and a presence line, none of which the dial moves.
  'zero-market-dial-moves-no-bound': [
    drop(null, { max: 5 }),
    drop(null, { option: 19 }),
    drop(null),
  ],
  // The boots without their life line.
  'no-market': [drop(76), drop(29), drop(30)],
  'no-trade-matchable-mods': [],
  'own-listings-emptied-the-set': BOOTS,
  'unconvertible-currency-refusal': BOOTS,
  'a-trade-error-body-on-a-search-throws': BOOTS,
  // S13 AC28: replayed with the case's liquidity rows (walk.replay.test.ts).
  'learned-noise-is-batch-dropped': BOOTS,
  // S13 AC30: the count oracle cases (walk.replay.test.ts).
  'oracle-agreed': ORACLE_WEAPON,
  'oracle-named-another-mod': ORACLE_HELMET,
  'oracle-skipped-budget': ORACLE_WEAPON,
  'oracle-skipped-fill-under-two': WEAPON,
  'oracle-skipped-guess-not-foldable': ORACLE_BOW,
  'oracle-skipped-zero-market': ORACLE_BOOTS,
  'oracle-error-body-falls-back-to-the-guess': ORACLE_WEAPON,
  'batch-drop-after-an-unconstrained-drop': ORACLE_WEAPON,
} as const satisfies Readonly<Record<string, readonly StatShape[]>>;

/** S13 R39: the double of the live pseudo tables the oracle cases read: one rule per mapped pseudo id. */
export const oraclePseudoTables = (): PseudoTables => ({
  rules: ORACLE_PSEUDO_IDS.map((id) => ({
    pseudo: `+# ${id}`,
    group: null,
    stats: [{ ref: `feeder of ${id}`, multiplier: 1, required: false }],
  })),
  statByRef: (ref) =>
    ref.startsWith('feeder of ')
      ? [
          {
            ref,
            tradeIds: [`explicit.stat_${ref.slice('feeder of '.length)}`],
            matchers: [{ text: '+# feeder', negate: false }],
            inverted: false,
          },
        ]
      : [],
  elements: new Map(),
});

/** The case names AC46 replays: the game-neutral synthetic rows of the spec's Fixture tests table. */
export const REPLAYED_CASES: readonly string[] = Object.keys(SHAPES);

const DOMAIN = {
  drop: 'explicit',
  implicit: 'implicit',
  gem: 'explicit',
  'enchant-gem': 'enchant',
} as const;

// Class 5 (no class word) for every droppable, so ties keep input order (R9); a skill-level ref for the gem lines (R8).
const statRefOf = (shape: StatShape, n: number): string =>
  shape.ref ??
  (shape.role === 'gem' || shape.role === 'enchant-gem'
    ? `+# to Level of all Skills ${String(n)}`
    : `Fixture line ${String(n)}`);

// The first id of a count group is the stat's own, the others carry their index.
const suffixOf = (k: number): string => (k === 0 ? '' : `_${String(k)}`);

const statOf = (shape: StatShape, n: number): StatFilter => {
  const domain = shape.id?.slice(0, shape.id.indexOf('.')) ?? DOMAIN[shape.role];
  const ids = shape.ids ?? 1;
  return {
    tradeIds:
      shape.id === undefined
        ? Array.from({ length: ids }, (_, k) => `${domain}.stat_${String(n)}${suffixOf(k)}`)
        : [shape.id],
    text: `${statRefOf(shape, n)} (${shape.role})`,
    statRef: statRefOf(shape, n),
    tag: domain,
    roll: { min: shape.min, max: shape.max ?? null, dp: false, tradeInvert: false, goodness: 0.5 },
    option: shape.option ?? null,
    sourceTiers: [null],
    hidden: false,
    disabled: false,
  };
};

/** The PoE2 stat set of a replayed case, in rung-0 order; a name outside `REPLAYED_CASES` is a broken test. */
export const poe2StatSet = (caseName: string): StatFilter[] => {
  const byName: Readonly<Record<string, readonly StatShape[] | undefined>> = SHAPES;
  const shapes = byName[caseName];
  if (shapes === undefined) {
    throw new Error(`poe2StatSet: ${caseName} is not a replayed case`);
  }
  return shapes.map((shape, n) => statOf(shape, n + 1));
};

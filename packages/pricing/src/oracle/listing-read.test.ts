// @layer unit. S13 R34, AC31, AC35: the hashed ids and best rolls a trade2 listing carries for the count oracle.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { loadFullLadderInputs } from '../testing/old-pricer/full-ladder-inputs.ts';
import { loadLadderPure } from '../testing/old-pricer/ladder-pure.ts';
import {
  bestRolls,
  hashedIds,
  rollOfLine,
  type ListingLike,
  type PseudoReader,
} from './listing-read.ts';

const CaseSchema = z.looseObject({
  name: z.string(),
  id: z.string().optional(),
  item: z.unknown().optional(),
});
const RollsSchema = z.array(z.looseObject({ id: z.string(), roll: z.number() }));
const SectionSchema = z.looseObject({
  present: z.array(CaseSchema.extend({ expected: z.array(z.string()) })),
  rolls: z.array(CaseSchema.extend({ expected: RollsSchema })),
  signedRolls: z.array(CaseSchema.extend({ expected: RollsSchema })),
});

const section = () =>
  SectionSchema.parse(loadLadderPure().sections.find((s) => s.section === 'countOracle'));

/** A case names its listing by archived id, or holds a bare item. */
const listingOf = (c: z.infer<typeof CaseSchema>): ListingLike =>
  c.id === undefined ? { item: c.item } : (loadFullLadderInputs().listings[c.id] ?? {});

const byId = (a: string, b: string): number => (a < b ? -1 : 1);

const sortedRolls = (rolls: ReadonlyMap<string, number>) =>
  [...rolls].map(([id, roll]) => ({ id, roll })).toSorted((a, b) => (a.id < b.id ? -1 : 1));

/** `utilityMods` is a PoE1 array: PoE2 reads no utility line (R34), so its PoE1 expectation is left out. */
const POE1_ONLY_DOMAIN = 'utility.';

// The fixture's sign table (`signStats`), as its expectations read it: a `reduced` line of Movement Speed or Action
// Speed is indexed negated, every other line keeps its printed number.
const SIGNED = ['explicit.stat_2250533757', 'explicit.stat_2878959938'] as const;
const signReader = (): PseudoReader => ({
  folds: new Set(),
  totalOf: () => null,
  flips: (id, description) => SIGNED.some((s) => s === id) && description.includes('reduced'),
});

/** The archived PoE2 ring of `Poe2CountOracleTests.cs:16-39`. */
const poe2Listing = (): ListingLike => ({
  item: {
    explicitMods: [
      {
        hash: 'stat.fractured.stat_1671376347',
        domain: 'fractured',
        description: '+35% to [Resistances|Lightning Resistance]',
      },
      {
        hash: 'stat.explicit.stat_3484657501',
        domain: 'explicit',
        description: '+294 to [Armour|Armour]',
      },
      {
        hash: 'stat.explicit.stat_4220027924',
        domain: 'explicit',
        description: '+28% to [Resistances|Cold Resistance]',
      },
      {
        hash: 'stat.desecrated.stat_3484657501',
        domain: 'desecrated',
        description: '+65 to [Armour|Armour]',
      },
      {
        hash: 'stat.desecrated.stat_1062208444',
        domain: 'desecrated',
        description: '35% increased [Armour|Armour]',
      },
    ],
    runeMods: [
      {
        hash: 'stat.rune.stat_2280525771',
        domain: 'rune',
        description: '[ShamanOnlyMods|Bonded]: +60 to maximum Life',
      },
    ],
    extended: {
      hashes: {
        rune: [['rune.stat_2280525771', null]],
        crafted: [['crafted.stat_1671376347', null]],
        explicit: [
          ['explicit.stat_3484657501', [1]],
          ['explicit.stat_4220027924', [2]],
        ],
        implicit: [['implicit.stat_3362812763', [0]]],
        fractured: [['fractured.stat_1671376347', [0]]],
        desecrated: [
          ['desecrated.stat_3484657501', [0]],
          ['desecrated.stat_1062208444', [0]],
        ],
      },
    },
  },
});

describe('listing read', () => {
  it("the ladder-pure.json countOracle payload and roll cases (a rich payload, no extended block, null, one mod in each read array, the best of two rolls for one id, no arrays, a bare hash and a mod with no roll, the negated and inverted wordings) answer their expected ids and rolls over PoE2's read arrays", () => {
    const { present, rolls, signedRolls } = section();
    expect(present.length + rolls.length + signedRolls.length).toBeGreaterThan(0);
    for (const c of present) {
      expect([...hashedIds(listingOf(c))].toSorted(byId), c.name).toEqual(
        c.expected.toSorted(byId),
      );
    }
    for (const c of rolls) {
      const expected = c.expected.filter((row) => !row.id.startsWith(POE1_ONLY_DOMAIN));
      expect(sortedRolls(bestRolls(listingOf(c), null)), c.name).toEqual(expected);
    }
    for (const c of signedRolls) {
      expect(sortedRolls(bestRolls(listingOf(c), signReader())), c.name).toEqual(c.expected);
    }
    expect(rollOfLine('Adds 15 to 32 Cold Damage to Attacks')).toBe(23.5);
    expect(rollOfLine('Has Greater Elder Influence')).toBeNull();
  });

  it('the hash and roll cases of Poe2CountOracleTests.cs rewritten as specifications pass, a runeMods line is never read and a fractured, desecrated or crafted id also counts as its explicit twin', () => {
    // RollsOf_Poe2Listing_ReadsCraftingDomainsAsExplicitAndNoRune
    const rolls = bestRolls(poe2Listing(), null);
    expect(rolls.get('fractured.stat_1671376347')).toBe(35);
    expect(rolls.get('explicit.stat_1671376347')).toBe(35);
    expect(rolls.get('explicit.stat_1062208444')).toBe(35);
    expect(rolls.get('explicit.stat_3484657501')).toBe(294 + 65);
    expect(rolls.get('desecrated.stat_3484657501')).toBe(65);
    expect(rolls.has('rune.stat_2280525771')).toBe(false);
    // PresentIdsOf_Poe2Listing_EchoesTheExplicitTwinOfAFracturedMod
    const present = hashedIds(poe2Listing());
    expect(present.has('explicit.stat_1671376347')).toBe(true);
    expect(present.has('explicit.stat_1062208444')).toBe(true);
    expect(present.has('explicit.stat_2280525771')).toBe(false);
  });

  it('a reader double whose flips answers true for an inverted stat worded "15% increased Flask Charges used" makes its best roll -15, the same line with no reader reads 15, so a check of the wording\'s words alone fails the case', () => {
    const id = 'explicit.stat_3741323227';
    const listing: ListingLike = {
      item: {
        explicitMods: [{ hash: `stat.${id}`, description: '15% increased Flask Charges used' }],
      },
    };
    const inverted: PseudoReader = {
      folds: new Set(),
      totalOf: () => null,
      flips: (stat) => stat === id,
    };
    expect(bestRolls(listing, inverted).get(id)).toBe(-15);
    expect(bestRolls(listing, null).get(id)).toBe(15);
  });
});

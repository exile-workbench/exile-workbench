// isIdentity (S4 R8): the PoE2 identity list, relaxed by roll before a drop, a drop is a labelled floor.
// Old repo: `src/Ladder/Suggest/Poe2LadderPolicy.cs:36-51, 118-133`. Research 47: what prices a PoE2
// item, a study of 18.10.2026 that is not published. Not identity by the same research: a
// `desecrated.` id (entry 4, identity once a probe shows it is a strict filter), an anointment (entry 5),
// runes and augment sockets (entry 9), catalyst quality (entry 10).
import type { StatFilter } from '../types.ts';

/** PoE2's `+N to Level of all <X> Skills` (EE2's ref drops the sign, a rolled line keeps it). */
const SKILL_LEVEL_REF = /^\+?(?:#|\d+) to Level of all .*Skills/u;

/** An explicit or an enchant: a rune's, desecrated or crafted copy of the line is not identity. */
const SKILL_LEVEL_DOMAIN = /^(?:explicit|enchant)\./u;

const tradeIdOf = (stat: StatFilter): string => stat.tradeIds[0] ?? '';

const IDENTITY = [
  {
    name: 'implicit',
    matches: (stat: StatFilter): boolean => tradeIdOf(stat).startsWith('implicit.'),
    source: 'research 47 entry 1: implicit. filters match implicit mods only (792 of 792)',
  },
  {
    name: 'corruption enchant',
    matches: (stat: StatFilter): boolean => stat.tag === 'corrupted',
    source:
      'research 47 entry 2: 17 of 17 enchant lines on corrupted listings are corruption outcomes; PoB2 TradeQueryGenerator.lua:92, 224',
  },
  {
    name: 'fractured',
    matches: (stat: StatFilter): boolean => tradeIdOf(stat).startsWith('fractured.'),
    source: 'research 47 entry 3: the fractured. filter is strict (158 of 158)',
  },
  {
    name: 'skill level',
    matches: (stat: StatFilter): boolean =>
      SKILL_LEVEL_DOMAIN.test(tradeIdOf(stat)) && SKILL_LEVEL_REF.test(stat.statRef),
    source:
      '#512: the PoE2 twin of the gem-level rule, explicit or enchant only; research 47 entry 6',
  },
] as const;

/** True exactly when one entry of the identity list matches the stat. */
export const isIdentity = (stat: StatFilter): boolean =>
  IDENTITY.some((entry) => entry.matches(stat));

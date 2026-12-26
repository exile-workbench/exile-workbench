// @layer unit. S23 AC14 (R19), R14, R17: the PoE1 policy's facts, its identity rule, its tier depth over PoB1's
// tables and the amulet carry list.
import { describe, expect, it } from 'vitest';
import { dropKey } from '../rank/drop-order.ts';
import { inputOf } from '../testing/market.ts';
import type { Poe1TierTable, StatFilter } from '../types.ts';
import { policyOf } from './index.ts';
import { poe1Policy } from './poe1.ts';
import { poe2Policy } from './poe2.ts';

const statOf = (tradeId: string, statRef: string, tag: string): StatFilter => ({
  tradeIds: [tradeId],
  text: statRef,
  statRef,
  tag,
  roll: null,
  option: null,
  sourceTiers: [],
  hidden: false,
  disabled: false,
});

const TAGS = [
  'fractured',
  'synthesised',
  'corrupted',
  'implicit',
  'shaper',
  'elder',
  'crusader',
  'hunter',
  'redeemer',
  'warlord',
] as const;

describe('PoE1 policy', () => {
  it('prices in chaos, needs only the divine rate, declares pseudo, the oracle and weights, and reads the oracle (S30 R3)', () => {
    expect([poe1Policy.game, poe1Policy.unitCurrency]).toEqual(['poe1', 'chaos']);
    expect(poe1Policy.requiredRates).toEqual(['divine']);
    expect([poe1Policy.trashMaxChaos, poe2Policy.trashMaxChaos]).toEqual([2, null]);
    expect([poe1Policy.usesPseudo, poe1Policy.usesCountOracle, poe1Policy.usesWeights]).toEqual([
      true,
      true,
      true,
    ]);
    expect(poe1Policy.readsCountOracle).toBe(true);
    expect(poe1Policy.amuletCarryHashes.size).toBe(7);
  });

  it('policyOf picks the PoE1 policy for poe1 and the PoE2 one for poe2', () => {
    expect([policyOf('poe1'), policyOf('poe2')]).toEqual([poe1Policy, poe2Policy]);
  });

  it('refuses not-ported without the PoE1 request builder port', () => {
    expect(poe1Policy.buildQuery(inputOf([]), [], {})).toEqual({
      ok: false,
      error: { kind: 'not-ported', error: 'PoE1 request builder missing' },
    });
  });
});

describe('PoE1 isIdentity', () => {
  it('true for each R19 tag, an implicit id, the explicit fire skill gem line and the enchant socketed gem line', () => {
    const identity = [
      ...TAGS.map((tag) => statOf('explicit.stat_1', '+# to maximum Life', tag)),
      statOf('implicit.stat_2', '+# to Strength', 'explicit'),
      statOf('explicit.stat_599749213', '+1 to Level of all Fire Skill Gems', 'explicit'),
      statOf('enchant.stat_3', '+2 to Level of Socketed Gems', 'enchant'),
    ];
    expect(identity.filter((stat) => !poe1Policy.isIdentity(stat))).toEqual([]);
  });

  it('false for the crafted copy of the gem line and a plain explicit', () => {
    const plain = [
      statOf('crafted.stat_599749213', '+1 to Level of all Fire Skill Gems', 'crafted'),
      statOf('explicit.stat_4', '+# to maximum Life', 'explicit'),
    ];
    expect(plain.map((stat) => poe1Policy.isIdentity(stat))).toEqual([false, false]);
  });
});

const tableOf = (): Poe1TierTable => ({
  entries: new Map([
    [
      '1',
      [
        { keys: ['str_int_armour', 'default'], weights: [100, 0] },
        { keys: ['helmet', 'default'], weights: [50, 0] },
        { keys: ['ring', 'default'], weights: [10, 0] },
      ],
    ],
  ]),
  bases: new Map([
    ['Hubris Circlet', { tags: [], armour: false, evasion: false, energyShield: true }],
    ['Praetor Crown', { tags: [], armour: true, evasion: false, energyShield: true }],
  ]),
});

describe('PoE1 tier depth', () => {
  it('counts the entries a base rolls by its category and armour archetype tags, null without the PoE1 table', () => {
    const tables = { tierTable: null, poe1TierTable: tableOf() };
    const stat = statOf('explicit.stat_1', '+# to maximum Life', 'explicit');
    const crown = poe1Policy.tierDepthOf('Helmet', 'Praetor Crown', tables);
    const circlet = poe1Policy.tierDepthOf('Helmet', 'Hubris Circlet', tables);
    expect([crown?.(stat), circlet?.(stat)]).toEqual([2, 1]);
    expect(poe1Policy.tierDepthOf('Helmet', 'Praetor Crown', { tierTable: null })).toBeNull();
  });

  it('an amulet carry stat takes the top class on an amulet under the PoE1 policy only', () => {
    const carry = statOf('explicit.stat_599749213', '+# to Strength', 'explicit');
    const onAmulet = dropKey(carry, null, { policy: poe1Policy, category: 'Amulet' });
    const onPoe2 = dropKey(carry, null, { policy: poe2Policy, category: 'Amulet' });
    expect([onAmulet, onPoe2]).toEqual([10, 2.8]);
  });
});

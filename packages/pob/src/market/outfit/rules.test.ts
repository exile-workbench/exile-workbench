// @layer unit. What a set may not take away from a build: the resistances at their cap, the floors of the caller, what a row calls broken.
import { describe, expect, it } from 'vitest';
import type { Measurement, PobValue } from '../../engine/protocol.ts';
import { NO_NUMBERS } from '../../measure/measure.ts';
import type { Loss, MeasuredRow } from '../../measure/row.ts';
import { valueOf } from '../../answers/value.ts';
import { wearing } from '../slot.testkit.ts';
import { setRules, squireHolds, type Hold } from './rules.ts';

/** Fire at its cap with 10 to spare, cold 5 under it, 3 Spirit and 20 Strength to spare. */
const NOW = {
  ...{ FireResist: 75, FireResistTotal: 85, MissingFireResist: 0 },
  ...{ ColdResist: 70, ColdResistTotal: 70, MissingColdResist: 5 },
  ...{ LightningResist: 75, LightningResistTotal: 75, MissingLightningResist: 0 },
  ...{ ChaosResist: 0, ChaosResistTotal: 0, MissingChaosResist: 75, ChaosInoculation: true },
  ...{ SpiritUnreserved: 3, Str: 100, ReqStr: 80, Life: 2000 },
} as const satisfies Readonly<Record<string, PobValue>>;

const baseOf = (): Measurement => ({
  ...wearing([]),
  outputs: new Map(Object.entries(NOW)),
});

const row = (after: Partial<Record<keyof typeof NOW, number>>, losses: readonly Loss[] = []) =>
  ({
    ...{ ...NO_NUMBERS, name: 'a set', changes: [], marks: [], losses },
    ...{ status: 'measured', reason: null, score: 0.1 },
    moved: Object.entries(after).map(([name, to]) => ({
      ...{ name, from: valueOf(baseOf().outputs.get(name)), to: valueOf(to) },
    })),
  }) satisfies MeasuredRow;

const rules = (hold: readonly Hold[] = [], more: { readonly later?: true } = {}) =>
  setRules({ base: baseOf(), hold, later: more.later === true });

const textsOf = (each: MeasuredRow, of = rules()): readonly string[] =>
  of.brokenBy(each).map(({ text }) => text);

const loss = (kind: 'cap' | 'requirement' | 'cost', what: string): Loss => ({
  ...{ breaks: true, kind, what, from: null, to: null },
});

describe('what a set may not take away', () => {
  it('is a resistance at its cap now, and not one that is under it already', () => {
    expect(rules().capped).toEqual(['Fire', 'Lightning']);
    expect(textsOf(row({ FireResist: 71, MissingFireResist: 4 }))).toEqual([
      'Fire resistance 4% under its cap',
    ]);
    const cold = loss('cap', 'Cold resistance (%), its cap is 75');
    expect(textsOf(row({ ColdResist: 60, MissingColdResist: 15 }, [cold]))).toEqual([]);
  });

  it('is a floor of the caller, that of an output Path of Building does not compute too', () => {
    const held = rules([
      { stat: 'Life', least: 1900 },
      { stat: 'Ward', least: 1 },
    ]);

    expect(textsOf(row({ Life: 1899 }), held)).toEqual([
      'Life is 1,899, it has to be at least 1,900',
      'Ward is not computed, it has to be at least 1',
    ]);
    expect(textsOf(row({ Life: 1900 }), rules([{ stat: 'Life', least: 1900 }]))).toEqual([]);
  });

  it('is a resistance of the Squire at the cap of a monster', () => {
    const outputs = new Map([
      ...baseOf().outputs,
      ...Object.entries({ 'Squire.FireResist': 75, 'Squire.ColdResist': 74 }),
    ]);

    expect(squireHolds({ ...baseOf(), outputs })).toEqual([
      { stat: 'Squire.FireResist', least: 75 },
    ]);
    expect(squireHolds(baseOf())).toEqual([]);
  });

  it('is what a row calls broken, a need of the wearer only when it is not for later', () => {
    const broken = row({}, [
      loss('requirement', 'cannot be worn now: Belt'),
      loss('cost', 'Spirit'),
    ]);

    expect(textsOf(broken)).toEqual(['cannot be worn now: Belt', 'Spirit']);
    expect(textsOf(broken, rules([], { later: true }))).toEqual(['Spirit']);
    const missing = [{ what: 'level', need: 80, have: 70 }] as const;
    expect(textsOf({ ...row({}), wearable: { ok: false, missing } })).toEqual([
      'an item of it cannot be worn now',
    ]);
  });
});

describe('the margins', () => {
  it('count what stands past the cap, Spirit, the attributes over their need and the floors', () => {
    const held = rules([{ stat: 'Life', least: 1500 }]);

    expect(held.marginsOf(row({}))).toEqual([10, 0, 3, 20, 500]);
    expect(
      held.marginsOf(row({ FireResistTotal: 60, SpiritUnreserved: -2, ReqStr: 110, Life: 1000 })),
    ).toEqual([-15, 0, -2, -10, -500]);
  });
});

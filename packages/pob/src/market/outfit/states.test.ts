// @layer unit. A set in another state of the build: what the state itself breaks is not held against the set, whatever number it is told with.
import { describe, expect, it } from 'vitest';
import { valueOf } from '../../answers/value.ts';
import { NO_NUMBERS } from '../../measure/measure.ts';
import type { Loss, MeasuredRow } from '../../measure/row.ts';
import { wearing } from '../slot.testkit.ts';
import { SetState } from './states.ts';

const cost = (mana: number): Loss => ({
  ...{ breaks: true, kind: 'cost', from: null, to: null },
  what: `not enough unreserved mana to pay for Flameblast (the main skill, which costs ${String(mana)})`,
});

const row = (losses: readonly Loss[], life = 2000): MeasuredRow => ({
  ...{ ...NO_NUMBERS, name: 'a set', changes: [], marks: [], losses },
  ...{ status: 'measured', reason: null, score: 0.1 },
  moved: [{ name: 'Life', from: valueOf(2000), to: valueOf(life) }],
});

const stateWith = (own: MeasuredRow): SetState =>
  new SetState({
    ...{ state: { name: 'the banner is down', changes: [] }, row: own, base: wearing([]) },
    ...{ hold: [{ stat: 'Life', least: 1900 }], later: false },
  });

describe('a set in another state', () => {
  it('does not answer for a cost the state itself cannot pay, whatever it is now', () => {
    const { broken } = stateWith(row([cost(40)])).told(row([cost(42)]));

    expect(broken).toEqual([]);
  });

  it('answers for what it breaks there itself, and for a floor the state still reaches', () => {
    const { broken } = stateWith(row([])).told(row([cost(42)], 1800));

    expect(broken.map(({ text }) => text)).toEqual([
      cost(42).what,
      'Life is 1,800, it has to be at least 1,900',
    ]);
  });
});

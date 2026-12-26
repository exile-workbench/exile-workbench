// @layer unit. A set in another state of the build: what the state itself breaks is not held against the set, whatever number it is told with.
import { describe, expect, it } from 'vitest';
import { valueOf } from '../../answers/value.ts';
import type { Measurement } from '../../engine/protocol.ts';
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

/** 2,000 life. */
const base = (): Measurement => {
  const made = wearing([]);
  return { ...made, outputs: new Map([...made.outputs, ['Life', 2000]]) };
};

const stateWith = (own: MeasuredRow, least = 1900): SetState =>
  new SetState({
    ...{ state: { name: 'the banner is down', changes: [] }, row: own, base: base() },
    ...{ hold: [{ stat: 'Life', least }], later: false },
  });

describe('a set in another state', () => {
  it('does not answer for a cost the state itself cannot pay, whatever it is now', () => {
    const { broken } = stateWith(row([cost(40)])).told(row([cost(42)]));

    expect(broken).toEqual([]);
  });

  it('holds a floor the build misses there by the same share of what it has there, and says so', () => {
    // 1,900 of the 2,000 of the build as given are 95%: of the 1,000 in the state they are 950.
    const state = stateWith(row([], 1000));

    expect(state.floors).toEqual([{ stat: 'Life', asked: 1900, has: 1000, least: 950 }]);
    expect(state.told(row([], 951)).broken).toEqual([]);
    expect(state.told(row([], 940)).broken).toMatchObject([
      { text: 'Life is 940, it has to be at least 950' },
    ]);
  });

  it('holds a floor over what the build has anywhere by what it has there', () => {
    const state = stateWith(row([], 1000), 2500);

    expect(state.floors).toEqual([{ stat: 'Life', asked: 2500, has: 1000, least: 1000 }]);
  });

  it('answers for what it breaks there itself, and for a floor the state still reaches', () => {
    const { broken } = stateWith(row([])).told(row([cost(42)], 1800));

    expect(broken.map(({ text }) => text)).toEqual([
      cost(42).what,
      'Life is 1,800, it has to be at least 1,900',
    ]);
  });
});

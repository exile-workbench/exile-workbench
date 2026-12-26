// @layer unit. S24 R29: the old PoE1 panel's trash rule: a band low at or under 2 chaos, never on a run with no band, an
// insufficient one or a stackable, and never for PoE2.
import { ChaosSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { isTrash } from './trash.ts';

const runOf = (low: number, status: 'ok' | 'insufficient_data' = 'ok') => ({
  status,
  band: { low: ChaosSchema.parse(low), high: ChaosSchema.parse(50) },
});
const ONE = { game: 'poe1', item: { stackSize: null } } as const;

describe('isTrash', () => {
  it('a PoE1 band low at 2 chaos or under is trash and one just above is not', () => {
    expect([0.5, 2, 2.01].map((low) => isTrash(runOf(low), ONE))).toEqual([true, true, false]);
  });

  it('an insufficient run, a run with no band and a stackable, a stack of one included, are never trash', () => {
    expect(isTrash(runOf(1, 'insufficient_data'), ONE)).toBe(false);
    expect(isTrash({ status: 'ok', band: null }, ONE)).toBe(false);
    expect(isTrash(runOf(1), { game: 'poe1', item: { stackSize: 1 } })).toBe(false);
  });

  it('PoE2 has no trash ceiling', () => {
    expect(isTrash(runOf(0.1), { ...ONE, game: 'poe2' })).toBe(false);
  });
});

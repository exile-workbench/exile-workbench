// @layer unit. S4 R13, amendment of 25.12.2026, AC70: over whole runs, `lowerRolls` speaks of the search the price came
// from, and a small whole roll that search left out stands at any roll.
import { describe, expect, it } from 'vitest';
import { copies, heldRoll, rolled, runOver } from '../testing/rolled-market.ts';

const LEVEL = '+2 to Level of all Spell Skills';
const STATS = [
  heldRoll(LEVEL, { min: 2, looseMin: 1 }),
  rolled(2, 80),
  rolled(3, 60),
  rolled(4, 40),
] as const;

describe('the lower rolls of a run', () => {
  const looser = copies('looser', { count: 30, divine: 1, rolls: [1, 80, 60, 40] });

  it('a price set by the exact copies names no lower roll, though a later search asked for less', async () => {
    const exact = copies('exact', { count: 4, divine: 30, rolls: [2, 80, 60, 40] });
    const { run, searches } = await runOver(STATS, [...exact, ...looser]);

    expect(searches.at(-1)?.[0]).toBe(1);
    expect([run.basis, run.divine]).toEqual(['anchor', 30]);
    expect(run).not.toHaveProperty('lowerRolls');
    expect(run.warnings.filter((line) => line.includes('lower rolls'))).toEqual([]);
  });

  it('too few exact copies set no price, so the market shown beside them still names the lower roll', async () => {
    const exact = copies('exact', { count: 1, divine: 30, rolls: [2, 80, 60, 40] });
    const { run } = await runOver(STATS, [...exact, ...looser]);

    expect([run.status, run.price, run.info === null]).toEqual(['insufficient_data', null, false]);
    expect(run.lowerRolls).toEqual([{ text: LEVEL, min: 1 }]);
  });

  it('a small whole roll the priced search left out stands at any roll', async () => {
    const without = copies('without', { count: 30, divine: 1, rolls: [-1, 80, 60, 40] });
    const { run } = await runOver(STATS, without);

    expect([run.status, run.droppedMods.includes(LEVEL)]).toEqual(['ok', true]);
    expect(run.lowerRolls).toEqual([{ text: LEVEL, min: null }]);
    expect(run.warnings.some((line) => line.includes(`${LEVEL} at any roll`))).toBe(true);
  });
});

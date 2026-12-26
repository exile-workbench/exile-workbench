// @layer unit. S4 R13, amendment of 25.12.2026, AC69: whole runs over a pool of listings that answers each search by its
// mins. A small whole roll searched at itself falls back alone when nothing is listed, and a price on it says so.
import { describe, expect, it } from 'vitest';
import { copies, heldRoll, rolled, runOver } from '../testing/rolled-market.ts';

const REST = [rolled(2, 72), rolled(3, 54), rolled(4, 36)] as const;
const MANA = 'Gain 4 Mana per enemy killed';

describe('dial over held rolls', () => {
  it('an empty search at the roll itself falls back on that line alone, one search more, to the price of before', async () => {
    const pool = [
      ...copies('peer', { count: 8, divine: 20, rolls: [3, 80, 60, 40] }),
      ...copies('weak', { count: 40, divine: 1, rolls: [2, 45, 35, 25] }),
    ];
    const before = await runOver([{ ...rolled(1, 3), text: MANA }, ...REST], pool);
    const now = await runOver([heldRoll(MANA, { min: 4, looseMin: 3 }), ...REST], pool);

    expect(now.searches).toEqual([[4, 72, 54, 36], ...before.searches]);
    expect(now.run.divine).toBe(before.run.divine);
    expect(now.run.divine).toBeGreaterThan(20);
    expect(now.run.lowerRolls).toEqual([{ text: MANA, min: 3 }]);
    expect([now.run.loweredMins, now.run.soften]).toEqual([
      before.run.loweredMins,
      before.run.soften,
    ]);
  });

  it('a search at the roll itself that finds a listing sends no fallback, and one with no held roll none either', async () => {
    const pool = copies('peer', { count: 12, divine: 20, rolls: [4, 80, 60, 40] });
    const found = await runOver([heldRoll(MANA, { min: 4, looseMin: 3 }), ...REST], pool);
    expect(found.searches).toEqual([[4, 72, 54, 36]]);
    expect(found.run).not.toHaveProperty('lowerRolls');

    const plain = await runOver([rolled(1, 90), ...REST], pool);
    expect(plain.searches[1]).toEqual([45, 36, 27, 18]);
  });

  it('the fallback is not one of the five searches of the walk: what only the fifth finds is still found and priced', async () => {
    const lines = [...REST, rolled(5, 30), rolled(6, 28), rolled(7, 26), rolled(8, 24)];
    const loose = [{ ...rolled(1, 3), text: MANA }, ...lines];
    const held = [heldRoll(MANA, { min: 4, looseMin: 3 }), ...lines];
    const empty = await runOver(loose, []);
    expect(empty.searches).toHaveLength(5);
    expect((await runOver(held, [])).searches).toEqual([
      [4, 72, 54, 36, 30, 28, 26, 24],
      ...empty.searches,
    ]);

    const last = (empty.searches.at(-1) ?? []).map((min) => Math.max(min, -1));
    const pool = copies('late', { count: 12, divine: 5, rolls: last });
    const before = await runOver(loose, pool);
    const now = await runOver(held, pool);
    expect(now.searches).toEqual([[4, 72, 54, 36, 30, 28, 26, 24], ...before.searches]);
    expect([now.run.status, now.run.divine]).toEqual(['ok', before.run.divine]);
    expect(now.run.divine).toBeGreaterThan(5);
  });

  it("a caller's limit of 5 leaves the fallback out of its count, and a background run's is the end of everything it sends", async () => {
    const lines = [...REST, rolled(5, 30), rolled(6, 28), rolled(7, 26), rolled(8, 24)];
    const held = [heldRoll(MANA, { min: 4, looseMin: 3 }), ...lines];
    const all = await runOver(held, []);
    expect(all.searches).toHaveLength(6);

    const limited = await runOver(held, [], { maxSearches: 5 });
    expect(limited.searches).toEqual(all.searches);
    const background = await runOver(held, [], { maxSearches: 5, priority: 'background' });
    expect(background.searches).toEqual(all.searches.slice(0, 5));
  });
});

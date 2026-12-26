// @layer unit. S7 R18: the type checks of a full run take turns, and none is left out.
import { describe, expect, it } from 'vitest';
import { atMost } from './at-most.mjs';

describe('jobs side by side', () => {
  it('never more than the number, every item once, the answers in the order of the items', async () => {
    let open = 0;
    let most = 0;
    const answers = await atMost(3, [5, 1, 4, 2, 3, 1, 2], async (turns) => {
      open += 1;
      most = Math.max(most, open);
      for (let i = 0; i < turns; i += 1) {
        await Promise.resolve();
      }
      open -= 1;
      return turns * 10;
    });

    expect(most).toBe(3);
    expect(answers).toEqual([50, 10, 40, 20, 30, 10, 20]);
  });

  it('a job that throws is thrown, and no items is no job', async () => {
    const broken = atMost(2, [1, 2, 3], async (n) =>
      n === 3 ? Promise.reject(new Error('boom')) : Promise.resolve(n),
    );

    await expect(broken).rejects.toThrow('boom');
    expect(await atMost(2, [], async (n) => Promise.resolve(n))).toEqual([]);
  });
});

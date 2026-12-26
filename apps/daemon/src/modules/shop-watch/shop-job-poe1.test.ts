// @layer unit. S28 R3, R7, AC3: the shop-watch job spec of each game.
import type { TickOutcome } from '@exile-workbench/workers';
import { describe, expect, it } from 'vitest';
import { ShopWatchSettingsSchema } from './settings.ts';
import { shopWatchJobSpec } from './shop-job.ts';

const tick = async (): Promise<TickOutcome> => Promise.resolve('unchanged');

describe('shop-watch job per game', () => {
  it("the poe1 spec is S12a's with name shop-watch-poe1, game poe1, presence pause-while-other-game unknown run and enabled poe1Enabled, and the poe2 spec is unchanged", () => {
    const { poe1Enabled } = ShopWatchSettingsSchema.parse({});
    const enabled = (): boolean => poe1Enabled;
    const poe2 = shopWatchJobSpec({ enabled, tick });
    const schedule = {
      kind: 'in-process',
      intervalMs: 3_600_000,
      ceilingMs: 10_800_000,
      jitter: 0.1,
      standDownMs: 3_600_000,
      degradedAfterMs: 32_400_000,
      enabled,
      tick,
    } as const;
    expect(poe2).toEqual({
      ...schedule,
      name: 'shop-watch-poe2',
      game: 'poe2',
      presence: { policy: 'ignore', unknown: 'run' },
    });
    expect(shopWatchJobSpec({ game: 'poe2', enabled, tick })).toEqual(poe2);
    expect(shopWatchJobSpec({ game: 'poe1', enabled, tick })).toEqual({
      ...schedule,
      name: 'shop-watch-poe1',
      game: 'poe1',
      presence: { policy: 'pause-while-other-game', unknown: 'run' },
    });
    expect(enabled()).toBe(false);
  });
});

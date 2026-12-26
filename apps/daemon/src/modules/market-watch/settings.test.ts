// @layer unit. S12b R23, AC26: the section's defaults and its range.
import { describe, expect, it } from 'vitest';
import { MarketWatchSettingsSchema } from './settings.ts';

describe('market-watch settings', () => {
  it('an absent section reads off, 10, 12, and cutPercent 95 fails naming cutPercent', () => {
    expect(MarketWatchSettingsSchema.parse({})).toEqual({
      enabled: false,
      poe1Enabled: false,
      cutPercent: 10,
      cutHours: 12,
    });
    const bad = MarketWatchSettingsSchema.safeParse({ cutPercent: 95 });
    expect(bad.success ? [] : bad.error.issues.map((i) => i.path)).toEqual([['cutPercent']]);
    expect(MarketWatchSettingsSchema.safeParse({ cutHours: 169 }).success).toBe(false);
  });
});

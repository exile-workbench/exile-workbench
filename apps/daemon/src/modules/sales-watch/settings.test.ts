// @layer unit. S12c R20 / AC22: the sales-watch section is off when absent and refuses an unknown key.
import { describe, expect, it } from 'vitest';
import { SalesWatchSettingsSchema } from './settings.ts';

describe('sales-watch settings', () => {
  it('an absent section reads enabled false and an unknown key fails naming it', () => {
    expect(SalesWatchSettingsSchema.parse({})).toEqual({ enabled: false, poe1Enabled: false });
    expect(SalesWatchSettingsSchema.parse({ enabled: true })).toEqual({
      enabled: true,
      poe1Enabled: false,
    });
    const unknown = SalesWatchSettingsSchema.safeParse({ enabled: true, interval: 5 });
    expect(unknown.success).toBe(false);
    expect(JSON.stringify(unknown.error?.issues)).toContain('interval');
  });
});

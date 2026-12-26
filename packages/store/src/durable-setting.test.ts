// @layer unit. S9 R30: the store.durableFull setting, off unless the store section says true.
import { describe, expect, it } from 'vitest';
import {
  DurableSettingSchema,
  STORE_SETTINGS_SECTION,
  readDurableFull,
} from './durable-setting.ts';

describe('durable setting', () => {
  it('an absent store section reads false, durableFull true reads true and a non-boolean is refused naming store.durableFull', () => {
    expect(STORE_SETTINGS_SECTION).toBe('store');
    expect(DurableSettingSchema.parse({})).toEqual({ durableFull: false });
    expect(readDurableFull({ v: 1 })).toBe(false);
    expect(readDurableFull({ v: 1, store: {} })).toBe(false);
    expect(readDurableFull({ v: 1, store: { durableFull: false } })).toBe(false);
    expect(readDurableFull({ v: 1, store: { durableFull: true } })).toBe(true);
    expect(() => readDurableFull({ v: 1, store: { durableFull: 'yes' } })).toThrow(
      /store\.durableFull/,
    );
  });
});

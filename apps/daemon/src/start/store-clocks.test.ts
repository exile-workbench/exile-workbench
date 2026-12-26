// @layer unit. The daemon hands the store the clock adapter's real macrotask hop, the one the writer takes after a durable op.
import { describe, expect, it } from 'vitest';
import { createClock, nextMacrotask } from '../adapters/clock.ts';
import { storeClocks } from './store.ts';

describe('daemon store clocks', () => {
  it("pass the clock adapter's nextMacrotask as the store hop", () => {
    expect(storeClocks(createClock()).yieldMacrotask).toBe(nextMacrotask);
  });
});

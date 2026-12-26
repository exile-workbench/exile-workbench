// @layer unit. S13 R24, AC27: the value key of a stat's named, tiered sources.
import { describe, expect, it } from 'vitest';
import { valueKeyOf } from './value-key.ts';

describe('value key', () => {
  it('sources A tier 3, B tier 1, C tier 1 answer nt:B#T1, a stat with no named tiered source or no sourceNames answers null, and a tier 0 or an empty name is skipped', () => {
    expect(valueKeyOf({ sourceTiers: [3, 1, 1], sourceNames: ['A', 'B', 'C'] })).toBe('nt:B#T1');
    expect(valueKeyOf({ sourceTiers: [null, 2], sourceNames: ['A', null] })).toBeNull();
    expect(valueKeyOf({ sourceTiers: [1] })).toBeNull();
    expect(valueKeyOf({ sourceTiers: [0, 1, 4], sourceNames: ['A', '', 'D'] })).toBe('nt:D#T4');
  });
});

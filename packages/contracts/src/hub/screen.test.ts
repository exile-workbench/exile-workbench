// @layer unit. S14 R8, AC10: HubScreenSchema takes the HS1 bounds and refuses each shape outside them.
import { describe, expect, it } from 'vitest';
import { HubScreenSchema, HubScreensAnswerSchema } from './screen.ts';

const valid = {
  id: 'my-market',
  section: 'sell',
  title: 'My market',
  games: ['poe2'],
  noData: {},
} as const;

const accepts = (raw: unknown): boolean => HubScreenSchema.safeParse(raw).success;

describe('HubScreenSchema', () => {
  it('accepts the HS1 bounds and refuses an id with a capital or a space, 33 characters, empty or repeated games, a noData key outside games, an unknown key', () => {
    expect(accepts(valid)).toBe(true);
    expect(accepts({ ...valid, id: `a${'b'.repeat(31)}` })).toBe(true);
    expect(accepts({ ...valid, title: 'x'.repeat(40) })).toBe(true);
    expect(accepts({ ...valid, games: ['poe1', 'poe2'], noData: { poe1: 'M3' } })).toBe(true);

    expect(accepts({ ...valid, id: 'My-market' })).toBe(false);
    expect(accepts({ ...valid, id: 'my market' })).toBe(false);
    expect(accepts({ ...valid, id: `a${'b'.repeat(32)}` })).toBe(false);
    expect(accepts({ ...valid, games: [] })).toBe(false);
    expect(accepts({ ...valid, games: ['poe2', 'poe2'] })).toBe(false);
    expect(accepts({ ...valid, noData: { poe1: 'M3' } })).toBe(false);
    expect(accepts({ ...valid, order: 1 })).toBe(false);
    expect(accepts({ ...valid, title: '' })).toBe(false);
    expect(accepts({ ...valid, section: 'configure' })).toBe(false);
  });

  it('the answer carries each screen with its module and refuses one without', () => {
    expect(
      HubScreensAnswerSchema.safeParse({ ok: true, screens: [{ ...valid, module: 'hub' }] })
        .success,
    ).toBe(true);
    expect(HubScreensAnswerSchema.safeParse({ ok: true, screens: [valid] }).success).toBe(false);
  });
});

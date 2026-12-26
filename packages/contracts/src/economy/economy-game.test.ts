// @layer unit. S31 R9, D-S31P-3, D-S31P-6: the Economy query's game, and a ready answer with no exalted rate.
import { describe, expect, it } from 'vitest';
import { EconomyAnswerSchema, EconomyQuerySchema } from './index.ts';

const parses = (value: unknown): boolean => EconomyAnswerSchema.safeParse(value).success;

const ready = (rates: { readonly divineChaos: unknown; readonly exaltedChaos: unknown }) => ({
  ok: true,
  league: 'Mercenaries',
  state: 'ready',
  pass: { id: 1, ts: 1, downloadedMs: 1 },
  ...rates,
  categories: [],
  matched: 0,
  rows: [],
});

describe('Economy game', () => {
  it("game absent parses as today's query, poe1 and poe2 parse, poe3 fails", () => {
    expect(EconomyQuerySchema.parse({})).toEqual({
      sort: 'chaos',
      dir: 'desc',
      limit: 500,
      offset: 0,
      minChaos: 0,
    });
    expect(EconomyQuerySchema.parse({ game: 'poe1' })).toMatchObject({ game: 'poe1' });
    expect(EconomyQuerySchema.parse({ game: 'poe2' })).toMatchObject({ game: 'poe2' });
    expect(EconomyQuerySchema.safeParse({ game: 'poe3' }).success).toBe(false);
  });

  it('a ready answer with exaltedChaos null parses, a ready one with divineChaos null and a not-ready one with either rate fail', () => {
    expect(parses(ready({ divineChaos: 200, exaltedChaos: null }))).toBe(true);
    expect(parses(ready({ divineChaos: 200, exaltedChaos: 0.5 }))).toBe(true);
    expect(parses(ready({ divineChaos: null, exaltedChaos: null }))).toBe(false);
    expect(parses(ready({ divineChaos: null, exaltedChaos: 0.5 }))).toBe(false);
    const noPass = { state: 'no-pass', pass: null };
    expect(parses({ ...ready({ divineChaos: null, exaltedChaos: null }), ...noPass })).toBe(true);
    expect(parses({ ...ready({ divineChaos: 200, exaltedChaos: null }), ...noPass })).toBe(false);
    expect(parses({ ...ready({ divineChaos: null, exaltedChaos: 0.5 }), ...noPass })).toBe(false);
  });
});

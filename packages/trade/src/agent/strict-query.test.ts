// @layer unit. S34 R3, S35 R1: a door query is read from the raw string, so a member given twice is seen and refused.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readAgentQuery } from './strict-query.ts';

const QUERY = z.strictObject({
  name: z.string().max(500).exactOptional(),
  maxAgeMinutes: z.coerce.number().int().min(0).max(1440).exactOptional(),
  game: z.enum(['poe1', 'poe2']).exactOptional(),
});

const read = (raw: string): unknown => {
  const r = readAgentQuery(raw, QUERY, 'characters');
  return r.ok ? r : { failure: r.failure };
};

const badRequest = (text: string): unknown => ({ failure: { kind: 'bad-request', text } });

describe('readAgentQuery', () => {
  it("a member given twice and a value out of range answer 400 with the door's prefix", () => {
    expect(read('name=Character1&name=Character2')).toEqual(
      badRequest('bad agent character: query member "name" is given twice'),
    );
    expect(read('?maxAgeMinutes=1441')).toEqual(
      badRequest('bad agent character: maxAgeMinutes must be at most 1440'),
    );
  });

  it('an unknown member and a bad game answer the fixture texts, a good query reads typed', () => {
    expect(read('league=Standard')).toEqual(
      badRequest('bad agent character: unknown query member "league"'),
    );
    expect(read('game=poe3')).toEqual(
      badRequest('bad agent character: game must be "poe1" or "poe2", not "poe3"'),
    );
    expect(read('?name=Character%201&maxAgeMinutes=5&game=poe2')).toEqual({
      ok: true,
      value: { name: 'Character 1', maxAgeMinutes: 5, game: 'poe2' },
    });
    expect(read('')).toEqual({ ok: true, value: {} });
  });

  it('a __proto__ member is an unknown member, never a prototype', () => {
    expect(read('__proto__=x')).toEqual(
      badRequest('bad agent character: unknown query member "__proto__"'),
    );
  });
});

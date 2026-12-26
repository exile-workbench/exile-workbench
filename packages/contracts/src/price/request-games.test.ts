// @layer unit. S25 R10, AC6: PriceRequest is a union on game, each game with its own units, strict in every branch.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson, parseWith } from '../common/parse.ts';
import { PriceRequestSchema } from './request.ts';

const FIXTURE = 'packages/contracts/fixtures/price/request-games.json';

const FixtureSchema = z.strictObject({
  comment: z.string(),
  parse: z.record(z.string(), z.unknown()),
  violations: z.record(
    z.string(),
    z.strictObject({ request: z.unknown(), path: z.array(z.string()) }),
  ),
});

const fixture = (): z.infer<typeof FixtureSchema> => {
  const read = parseJson(readFixture(FIXTURE), FixtureSchema, 'RequestGamesFixture');
  if (!read.ok) {
    throw new Error(`${FIXTURE} does not match its shape`);
  }
  return read.value;
};

describe('PriceRequest per game', () => {
  it('poe2 exalted, poe2 chaos, poe1 chaos and poe1 divine parse, and poe1 exalted, poe2 divine, an unknown game and an extra member are contract violations naming the path', () => {
    const { parse, violations } = fixture();

    const parsed = Object.entries(parse).map(([label, body]) => [
      label,
      parseWith(PriceRequestSchema, 'PriceRequest', body).ok,
    ]);
    const refused = Object.entries(violations).map(([label, { request }]) => {
      const result = parseWith(PriceRequestSchema, 'PriceRequest', request);
      return [label, result.ok ? null : result.error.issues.map((issue) => issue.path)];
    });

    expect(parsed).toEqual([
      ['poe2Exalted', true],
      ['poe2Chaos', true],
      ['poe1Chaos', true],
      ['poe1Divine', true],
    ]);
    expect(refused).toEqual(Object.entries(violations).map(([label, { path }]) => [label, [path]]));
    expect(refused.map(([label]) => label)).toEqual([
      'poe1Exalted',
      'poe2Divine',
      'unknownGame',
      'extraMember',
    ]);
  });
});

// @layer unit. S8 Task 3: the poe.ninja PoE2 exchange path of one league and one type (R1). S17 R1: the unique types' stash path.
import {
  LeagueIdSchema,
  NINJA_EXCHANGE_TYPES,
  NINJA_TYPES,
  NINJA_UNIQUE_TYPES,
  type LeagueId,
} from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ninjaExchangePath } from './request.ts';

const league = (text: string): LeagueId => LeagueIdSchema.parse(text);

describe('ninjaExchangePath', () => {
  it('each unique type of Forbidden Rites is the stash item overview path with league=Forbidden+Rites, each exchange type keeps its path, and no dense path is built', () => {
    const paths = NINJA_TYPES.map((type) => ninjaExchangePath(league('Forbidden Rites'), type));
    expect(paths).toEqual([
      ...NINJA_EXCHANGE_TYPES.map(
        (type) => `/poe2/api/economy/exchange/current/overview?league=Forbidden+Rites&type=${type}`,
      ),
      ...NINJA_UNIQUE_TYPES.map(
        (type) =>
          `/poe2/api/economy/stash/current/item/overview?league=Forbidden+Rites&type=${type}`,
      ),
    ]);
    for (const path of paths) {
      expect(path).not.toMatch(/\/dense\//);
      expect(path).not.toContain('%20');
    }
  });
});

describe('request', () => {
  it('every league the bounds allow reads back from the query unchanged', () => {
    fc.assert(
      fc.property(
        fc
          .string({ minLength: 1, maxLength: 100 })
          .filter((s) => LeagueIdSchema.safeParse(s).success),
        fc.constantFrom(...NINJA_TYPES),
        (text, type) => {
          const path = ninjaExchangePath(league(text), type);
          const query = new URLSearchParams(path.slice(path.indexOf('?') + 1));
          expect(query.get('league')).toBe(text);
          expect(query.get('type')).toBe(type);
          expect([...query.keys()]).toEqual(['league', 'type']);
        },
      ),
    );
  });
});

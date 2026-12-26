// @layer unit. S35 R1, R6: the character queries are strict, and the PoE1 and PoE2 answers parse their scrubbed fixtures.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { parseJsonText } from '../json.ts';
import { withoutComment } from './partial.ts';
import {
  AgentCharacterAnswerSchema,
  AgentCharacterPoe2AnswerSchema,
  AgentCharacterQuerySchema,
  AgentCharactersAnswerSchema,
  AgentCharactersQuerySchema,
} from './characters.ts';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const fixture = (file: string): Readonly<Record<string, unknown>> => {
  const parsed = parseJsonText(readFixture(`packages/contracts/fixtures/agent/${file}`));
  if (!parsed.ok || !isRecord(parsed.value)) {
    throw new Error(`${file} is not an object`);
  }
  return parsed.value;
};

/** A copy of `value` without `key`. */
const without = (value: unknown, key: string): Record<string, unknown> =>
  isRecord(value) ? Object.fromEntries(Object.entries(value).filter(([k]) => k !== key)) : {};

describe('agent characters', () => {
  it('the queries coerce maxAgeMinutes 0..1440, need a name on the character door, refuse a 501-character name and an unknown member', () => {
    expect(
      AgentCharacterQuerySchema.safeParse({ name: 'Character2', maxAgeMinutes: '5' }).data,
    ).toEqual({ name: 'Character2', maxAgeMinutes: 5 });
    expect(AgentCharactersQuerySchema.safeParse({ maxAgeMinutes: '1441' }).success).toBe(false);
    expect(AgentCharactersQuerySchema.safeParse({ maxAgeMinutes: '-1' }).success).toBe(false);
    expect(AgentCharacterQuerySchema.safeParse({}).success).toBe(false);
    // S35 AC1, fixture errors.badRequest: an absent name reads `name is required`, as an empty one does.
    expect(AgentCharacterQuerySchema.safeParse({}).error?.issues[0]?.message).toBe(
      'name is required',
    );
    expect(AgentCharacterQuerySchema.safeParse({ name: '' }).error?.issues[0]?.message).toBe(
      'name is required',
    );
    expect(AgentCharacterQuerySchema.safeParse({ name: 'n'.repeat(501) }).success).toBe(false);
    expect(AgentCharacterQuerySchema.safeParse({ name: 'a\u0007b' }).success).toBe(false);
    expect(AgentCharactersQuerySchema.safeParse({ league: 'Standard' }).success).toBe(false);
    expect(AgentCharactersQuerySchema.safeParse({ game: 'poe3' }).success).toBe(false);
  });

  it('a character name of dots only is refused, as it would be a path segment, and a name with a dot inside is taken', () => {
    for (const name of ['.', '..', '...']) {
      expect(AgentCharacterQuerySchema.safeParse({ name }).error?.issues[0]?.message).toBe(
        'name is not a character name',
      );
    }
    expect(AgentCharacterQuerySchema.safeParse({ name: 'a.b' }).success).toBe(true);
  });

  it('the PoE1 list and character and the PoE2 list and character parse, a PoE1 answer refuses game and a PoE2 one needs body', () => {
    const poe1 = fixture('agent-character.json');
    const poe2 = fixture('agent-character-poe2.json');
    expect(AgentCharactersAnswerSchema.safeParse(poe1['listResponse']).success).toBe(true);
    expect(AgentCharactersAnswerSchema.safeParse(poe2['listResponse']).success).toBe(true);
    const character = poe1['response'];
    expect(AgentCharacterAnswerSchema.safeParse(character).success).toBe(true);
    expect(
      AgentCharacterAnswerSchema.safeParse(withoutComment(poe1['cachedResponse'])).success,
    ).toBe(true);
    expect(
      isRecord(character) &&
        AgentCharacterAnswerSchema.safeParse({ ...character, game: 'poe1' }).success,
    ).toBe(false);
    // The fixture writes `body` as a pointer to the upstream character it relays verbatim.
    const upstream = isRecord(poe2['upstream']) ? poe2['upstream']['character'] : undefined;
    const response = isRecord(poe2['response']) ? poe2['response'] : {};
    expect(response['body']).toBe('<upstream.character, verbatim>');
    expect(AgentCharacterPoe2AnswerSchema.safeParse({ ...response, body: upstream }).success).toBe(
      true,
    );
    expect(AgentCharacterPoe2AnswerSchema.safeParse(without(response, 'body')).success).toBe(false);
    expect(
      AgentCharacterPoe2AnswerSchema.safeParse({
        ...response,
        body: upstream,
        items: null,
        passives: null,
      }).success,
    ).toBe(true);
  });
});

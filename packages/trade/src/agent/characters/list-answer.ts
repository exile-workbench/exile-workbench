// S35 R6: the list of characters as the door answers it, the same for both games: GGG's array, each character by its four members and whether GGG marks it as played last.
import {
  AgentCharactersAnswerSchema,
  type AgentCharactersAnswer,
} from '@exile-workbench/contracts';
import type { AgentFailure } from '../refusal.ts';
import { ageOf, type CharacterCall, type CharacterRun, type HalfText } from './replay-plan.ts';

export const isObject = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A character's four members of the list; null = GGG sent no object. */
export const summaryOf = (c: unknown): Readonly<Record<string, unknown>> | null =>
  isObject(c)
    ? { name: c['name'], league: c['league'], class: c['class'], level: c['level'] }
    : null;

const listedOf = (c: unknown): unknown =>
  isObject(c) && c['current'] === true ? { ...summaryOf(c), current: true } : summaryOf(c);

type Listed = {
  readonly list: HalfText;
  /** What GGG's body holds where the characters stand. */
  readonly characters: unknown;
  /** The failure of a body that is not the documented shape. */
  readonly shape: AgentFailure;
};

export const listRunOf = (
  call: CharacterCall,
  { list, characters, shape }: Listed,
): CharacterRun<AgentCharactersAnswer> => {
  const answer = AgentCharactersAnswerSchema.safeParse({
    ok: true,
    account: call.account,
    ...ageOf([list], call.now),
    characters: Array.isArray(characters) ? characters.map(listedOf) : null,
  });
  return {
    outcome: answer.success ? { ok: true, answer: answer.data } : { ok: false, failure: shape },
    halves: { list },
  };
};

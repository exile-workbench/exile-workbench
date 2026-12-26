// The characters the client log showed (S48 R37, D-S48-21), folded line by line: one a name, and a lower level under a held name is a new character after a delete.
import { z } from 'zod';
import type { LogFact } from './log-lines.ts';

const atMs = z.int().min(0);
const level = z.int().min(1).max(100);

/** What the store holds of one. */
export type SeenCharacter = {
  readonly name: string;
  readonly class: string;
  readonly level: number;
  /** The one the log named last. */
  readonly league?: string;
  readonly seenAtMs: number;
  /** When its level was last told, absent = `seenAtMs`: a death tells none. */
  readonly levelAtMs?: number;
  /** Its first line that told a level: which loaded build can be its own. */
  readonly first: { readonly atMs: number; readonly level: number; readonly class: string };
};

export const SeenCharacterSchema: z.ZodType<SeenCharacter> = z.object({
  name: z.string().min(1).max(64),
  class: z.string().min(1).max(40),
  level,
  league: z.string().min(1).max(100).exactOptional(),
  seenAtMs: atMs,
  levelAtMs: atMs.exactOptional(),
  first: z.object({ atMs, level, class: z.string().min(1).max(40) }),
});

/** R37: how many are kept a game. */
export const MAX_SEEN = 200;

const after = (held: SeenCharacter | undefined, fact: LogFact): SeenCharacter | null => {
  if (fact.kind === 'death') {
    // A death tells no class and no level: with none held there is no character to speak of.
    return held === undefined
      ? null
      : { ...held, seenAtMs: fact.atMs, levelAtMs: held.levelAtMs ?? held.seenAtMs };
  }
  // A level never falls, so a lower one is another character that took the name.
  const same = held !== undefined && fact.level >= held.level ? held : null;
  const league = fact.league ?? same?.league;
  return {
    ...{ name: fact.name, class: fact.class, level: fact.level, seenAtMs: fact.atMs },
    ...(league === undefined ? {} : { league }),
    first: same?.first ?? { atMs: fact.atMs, level: fact.level, class: fact.class },
  };
};

/** The held ones with the facts put on, the last seen at the end. The same list when nothing came of them. */
export const foldFacts = (
  seen: readonly SeenCharacter[],
  facts: readonly LogFact[],
): readonly SeenCharacter[] => {
  const byName = new Map(seen.map((character) => [character.name, character]));
  let changed = false;
  for (const fact of facts) {
    const character = after(byName.get(fact.name), fact);
    if (character !== null) {
      // Put at the end: the order of the lines, whatever the clock said.
      byName.delete(fact.name);
      byName.set(fact.name, character);
      changed = true;
    }
  }
  return changed ? [...byName.values()].slice(-MAX_SEEN) : seen;
};

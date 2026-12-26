// S34 R3, S35 R1, R13: the strict reading of a GET door's query from the raw string, where a member given twice is still visible.
import type { z } from 'zod';
import { badRequest, readStrict, type AgentDoor, type StrictRead } from './strict-body.ts';

/** `rawQuery` with or without its `?`; every value reaches the schema as a string (the schema coerces). */
export const readAgentQuery = <T>(
  rawQuery: string,
  schema: z.ZodType<T>,
  door: AgentDoor,
): StrictRead<T> => {
  const params = new URLSearchParams(rawQuery.startsWith('?') ? rawQuery.slice(1) : rawQuery);
  const seen = new Map<string, string>();
  for (const [key, value] of params) {
    if (seen.has(key)) {
      return badRequest(door, `query member "${key}" is given twice`);
    }
    seen.set(key, value);
  }
  // fromEntries defines own members, so a `__proto__` key stays a member the strict schema refuses.
  return readStrict(Object.fromEntries(seen), schema, {
    name: door,
    unknownWord: 'unknown query member',
  });
};

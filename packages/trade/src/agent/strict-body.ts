// S34 R3, S35 R1, R13: the strict reading of a door's body; every refusal a 400 with the door's prefix and the old wire's text.
import type { z } from 'zod';
import { parseJsonText } from '@exile-workbench/contracts';
import type { AgentFailure } from './refusal.ts';

export const AGENT_BODY_CAPS = {
  search: 65536,
  price: 1048576,
  ninja: 1048576,
  'item-filters': 1048576,
} as const;

export type AgentBodyDoor = keyof typeof AGENT_BODY_CAPS;

/** The door's 400 prefix, as the old wire and the old PoB client's fixtures spell it (ninja's is `ninja prices`). */
export const AGENT_PREFIX = {
  search: 'bad agent search: ',
  price: 'bad agent price: ',
  rates: 'bad agent rates: ',
  ninja: 'bad agent ninja prices: ',
  'item-filters': 'bad agent item: ',
  characters: 'bad agent character: ',
  builds: 'bad agent builds: ',
  'build-site': 'bad agent build-site: ',
} as const;

export type AgentDoor = keyof typeof AGENT_PREFIX;

export type BadRequest = Extract<AgentFailure, { kind: 'bad-request' }>;
export type StrictRead<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: BadRequest };

export const badRequest = (
  door: AgentDoor,
  reason: string,
): { ok: false; failure: BadRequest } => ({
  ok: false,
  failure: { kind: 'bad-request', text: `${AGENT_PREFIX[door]}${reason}` },
});

/** `game`'s refusal, naming the value as sent (fixture `errors.badGame`; a JSON null is not an absent member). */
export const gameText = (value: unknown): string =>
  `game must be "poe1" or "poe2", not ${JSON.stringify(value)}`;

const KIND: Readonly<Record<string, string>> = {
  string: 'a string',
  number: 'a number',
  int: 'an integer',
  boolean: 'true or false',
  object: 'an object',
  array: 'an array',
  null: 'null',
} as const;

const bound = (word: 'at most' | 'at least', limit: unknown, origin: string): string => {
  const n = String(limit);
  if (origin === 'string') {
    return `must be ${word} ${n} characters`;
  }
  return origin === 'array' || origin === 'set'
    ? `must hold ${word} ${n} items`
    : `must be ${word} ${n}`;
};

// The default texts in the old wire's words; a schema's own text wins over these (zod's precedence).
const defaultText = (issue: z.core.$ZodRawIssue): string => {
  if (issue.code === 'invalid_type') {
    return `must be ${KIND[issue.expected] ?? issue.expected}`;
  }
  if (issue.code === 'too_big') {
    return bound('at most', issue.maximum, issue.origin);
  }
  if (issue.code === 'too_small') {
    return bound('at least', issue.minimum, issue.origin);
  }
  if (issue.code === 'invalid_value') {
    return `must be one of ${issue.values.map((v) => JSON.stringify(v)).join(', ')}`;
  }
  return 'is not valid';
};

// `a.b[0].c`: a member after the first takes a dot, an index its brackets.
const segment = (key: PropertyKey, index: number): string => {
  if (typeof key === 'number') {
    return `[${String(key)}]`;
  }
  return index === 0 ? String(key) : `.${String(key)}`;
};

const pathText = (path: readonly PropertyKey[]): string => path.map(segment).join('');

/** An unknown member first (`league` above all), else the first issue. */
const reasonOf = (
  issues: readonly z.core.$ZodIssue[],
  game: unknown,
  unknownWord: string,
): string => {
  const unknown = issues.find((i) => i.code === 'unrecognized_keys');
  if (unknown?.code === 'unrecognized_keys') {
    const member = pathText([...unknown.path, unknown.keys[0] ?? '']);
    return `${unknownWord} "${member}"`;
  }
  const issue = issues[0];
  if (issue === undefined) {
    return 'is not valid';
  }
  const path = pathText(issue.path);
  if (path === 'game') {
    return gameText(game);
  }
  return path === '' || issue.message.startsWith(`${path} `)
    ? issue.message
    : `${path} ${issue.message}`;
};

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Checks a JSON object against the door's strict schema; shared by the body and the query reader. */
export const readStrict = <T>(
  object: Readonly<Record<string, unknown>>,
  schema: z.ZodType<T>,
  door: { readonly name: AgentDoor; readonly unknownWord: string },
): StrictRead<T> => {
  const parsed = schema.safeParse(object, { error: defaultText });
  return parsed.success
    ? { ok: true, value: parsed.data }
    : badRequest(door.name, reasonOf(parsed.error.issues, object['game'], door.unknownWord));
};

/**
 * Reads the raw text the plugin's parser hands over: past the door's cap (UTF-8 bytes) `request body larger than
 * <cap> bytes` unprefixed (nothing was read to be bad), not a JSON object `<prefix>the body must be a JSON object`,
 * then the strict schema.
 */
export const readAgentBody = <T>(
  raw: string,
  schema: z.ZodType<T>,
  door: AgentBodyDoor,
): StrictRead<T> => {
  const cap = AGENT_BODY_CAPS[door];
  if (new TextEncoder().encode(raw).byteLength > cap) {
    return {
      ok: false,
      failure: { kind: 'bad-request', text: `request body larger than ${String(cap)} bytes` },
    };
  }
  const json = parseJsonText(raw);
  return json.ok && isObject(json.value)
    ? readStrict(json.value, schema, { name: door, unknownWord: 'unknown field' })
    : badRequest(door, 'the body must be a JSON object');
};

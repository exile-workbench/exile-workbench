// Input validation before any grant (S3 R6, R7, R22): the S1 id bounds, the body rules and its own duplicate-key scan.
import {
  LeagueIdSchema,
  ListingIdSchema,
  parseJson,
  QueryIdSchema,
  type ContractViolation,
  type LeagueId,
  type ListingId,
  type QueryId,
  type Result,
} from '@exile-workbench/contracts';
import { z } from 'zod';
import type { ExchangeBody, QueryBody, Refused } from './types.ts';

/** R7: a body is at most 1 048 576 UTF-8 bytes (the old egress `MaxRequestBody`, `TradeEgressPolicy.cs:42`). */
const MAX_BODY_BYTES = 1_048_576;

const BodyObjectSchema = z.looseObject({});

/**
 * `securable` = instant buyout (verified live 11.10.2026, probe 34 `f/search-securable.json`; on the
 * exchange 25.10.2026, `r9-E2.json`). Exactly this string, no other case or type.
 */
const SecurableSchema = z.looseObject({
  query: z.looseObject({ status: z.looseObject({ option: z.literal('securable') }) }),
});

/** The account filter of a search body, the same path in both games (S12a R4). */
const AccountSchema = z.looseObject({
  query: z.looseObject({
    filters: z.looseObject({
      trade_filters: z.looseObject({
        filters: z.looseObject({ account: z.custom((v) => v !== undefined && v !== null) }),
      }),
    }),
  }),
});

const refused = (reason: 'invalid-input' | 'not-securable', detail: string): Refused => ({
  kind: 'refused',
  reason,
  retryAfterMs: null,
  detail,
});

/** `Refused{reason:'invalid-input'}` whose detail starts with the field it names. */
export const invalidInput = (field: string, rule: string): Refused =>
  refused('invalid-input', `${field}: ${rule}`);

const firstIssue = (violation: ContractViolation): string =>
  violation.issues[0]?.message ?? 'invalid';

// Generic over the schema, so a branded schema yields its brand.
const checkWith = <S extends z.ZodType>(
  schema: S,
  field: string,
  value: string,
): Result<z.output<S>, Refused> => {
  const parsed = schema.safeParse(value);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, error: invalidInput(field, parsed.error.issues[0]?.message ?? 'invalid') };
};

/** A league by S1's bounds (X5, X29): 1-100 characters, no control character, not `.` or `..`, no `/`, `\` or `%`. */
export const validateLeague = (league: string): Result<LeagueId, Refused> =>
  checkWith(LeagueIdSchema, 'league', league);

const MAX_ACCOUNT_LENGTH = 64;
const CONTROL = /\p{Cc}/u;

/** S12a R7: an account name of 1-64 UTF-16 code units, no control character, no surrounding white space. */
export const validateAccountName = (account: string): Result<string, Refused> => {
  if (account.length === 0 || account.length > MAX_ACCOUNT_LENGTH) {
    return {
      ok: false,
      error: invalidInput('account', `${String(account.length)} characters, not 1 to 64`),
    };
  }
  if (CONTROL.test(account)) {
    return { ok: false, error: invalidInput('account', 'holds a control character') };
  }
  if (account !== account.trim()) {
    return { ok: false, error: invalidInput('account', 'has leading or trailing white space') };
  }
  return { ok: true, value: account };
};

/** A query id by S1's bounds: 1-4096 characters, no control character. */
export const validateQueryId = (queryId: string): Result<QueryId, Refused> =>
  checkWith(QueryIdSchema, 'queryId', queryId);

/** Every listing id by S1's bounds (`/^[A-Za-z0-9]{1,128}$/`), the first bad one named by its index. */
export const validateListingIds = (
  ids: readonly string[],
): Result<readonly ListingId[], Refused> => {
  const valid: ListingId[] = [];
  for (const [index, id] of ids.entries()) {
    const checked = checkWith(ListingIdSchema, `ids[${String(index)}]`, id);
    if (!checked.ok) {
      return checked;
    }
    valid.push(checked.value);
  }
  return { ok: true, value: valid };
};

// One open container while scanning: `keys` is null for an array.
type Frame = { readonly keys: Set<string> | null; expectKey: boolean };

const ESCAPES = {
  '"': '"',
  '\\': '\\',
  '/': '/',
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
} as const satisfies Readonly<Record<string, string>>;

const escapeOf = (text: string, at: number): { readonly char: string; readonly next: number } => {
  const letter = text.charAt(at + 1);
  if (letter === 'u') {
    return {
      char: String.fromCharCode(Number.parseInt(text.slice(at + 2, at + 6), 16)),
      next: at + 6,
    };
  }
  const table: Readonly<Record<string, string>> = ESCAPES;
  return { char: table[letter] ?? letter, next: at + 2 };
};

// Reads the string literal opening at `start` of valid JSON text: its decoded value and the index past it.
const readString = (
  text: string,
  start: number,
): { readonly value: string; readonly end: number } => {
  let value = '';
  let at = start + 1;
  while (text.charAt(at) !== '"') {
    if (text.charAt(at) === '\\') {
      const escape = escapeOf(text, at);
      value += escape.char;
      at = escape.next;
    } else {
      value += text.charAt(at);
      at += 1;
    }
  }
  return { value, end: at + 1 };
};

const step = (stack: Frame[], char: string): void => {
  switch (char) {
    case '{':
      stack.push({ keys: new Set(), expectKey: true });
      return;
    case '[':
      stack.push({ keys: null, expectKey: false });
      return;
    case '}':
    case ']':
      stack.pop();
      return;
    case ',': {
      const top = stack.at(-1);
      if (top?.keys) {
        top.expectKey = true;
      }
      return;
    }
    default:
      return;
  }
};

/**
 * R7: the first key that repeats inside one object of valid JSON text, decoded, or null. A parser that
 * keeps the last `status.option` would otherwise pass R6 on a body that searches `any`.
 */
const duplicateKey = (text: string): string | null => {
  const stack: Frame[] = [];
  let at = 0;
  while (at < text.length) {
    if (text.charAt(at) !== '"') {
      step(stack, text.charAt(at));
      at += 1;
      continue;
    }
    const literal = readString(text, at);
    const top = stack.at(-1);
    if (top?.keys && top.expectKey) {
      if (top.keys.has(literal.value)) {
        return literal.value;
      }
      top.keys.add(literal.value);
      top.expectKey = false;
    }
    at = literal.end;
  }
  return null;
};

// R7 and R6/R22: size, one JSON object, no duplicate key, then `query.status.option` exactly `securable`.
const validateBody = (text: string): Result<string, Refused> => {
  // R5: a lone surrogate would go out as EF BF BD, so the bytes sent would differ from the text given.
  if (!text.isWellFormed()) {
    return { ok: false, error: invalidInput('body', 'holds a lone surrogate') };
  }
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > MAX_BODY_BYTES) {
    return {
      ok: false,
      error: invalidInput('body', `${String(bytes)} bytes, more than ${String(MAX_BODY_BYTES)}`),
    };
  }
  const parsed = parseJson(text, BodyObjectSchema, 'body');
  if (!parsed.ok) {
    return {
      ok: false,
      error: invalidInput('body', `not one JSON object: ${firstIssue(parsed.error)}`),
    };
  }
  const repeated = duplicateKey(text);
  if (repeated !== null) {
    return {
      ok: false,
      error: invalidInput('body', `duplicate key ${JSON.stringify(repeated.slice(0, 64))}`),
    };
  }
  if (!SecurableSchema.safeParse(parsed.value).success) {
    return {
      ok: false,
      error: refused('not-securable', 'body: query.status.option is not securable'),
    };
  }
  return { ok: true, value: text };
};

/** A search body (R5, R6, R7): the text unchanged, or the refusal naming `body`. */
export const validateSearchBody = (text: string): Result<QueryBody, Refused> => validateBody(text);

/** S27 R16: whether a validated search body carries an account filter; whose account it is the client does not know. */
export const namesAccount = (body: QueryBody): boolean => parseJson(body, AccountSchema, 'body').ok;

/** An exchange body (R22, R7): the text unchanged, or the refusal naming `body`. */
export const validateExchangeBody = (text: string): Result<ExchangeBody, Refused> =>
  validateBody(text);

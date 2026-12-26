// GGG rate-limit header parser (R3), a port of the old `RateLimitHeaders.TryParse` (`Limits.cs:429-520`):
// every rule's windows flatten into one set, as the upstream client does (common.ts:52-58).
import { SELF_RULE, SITE_SELF_RULE, TOO_MANY_REQUESTS } from './constants.ts';

export type ParsedWindow = {
  readonly rule: string;
  readonly max: number;
  readonly periodMs: number;
  readonly timeoutMs: number;
  readonly used: number;
};

export type ParsedRate = {
  readonly windows: readonly ParsedWindow[];
  readonly retryAfterMs: number;
  readonly restrictionMs: number;
  readonly aboutPacing: boolean;
};

type Triple = readonly [number, number, number];

// Go strconv.Atoi semantics: an optional sign, digits, nothing else (" 5" is refused).
const INTEGER = /^[+-]?\d+$/;

const parseInteger = (text: string): number | null => {
  if (!INTEGER.test(text)) {
    return null;
  }
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
};

// A triple that is not three integers is dropped whole, never guessed at.
const parseTriple = (text: string): Triple | null => {
  const parts = text.trim().split(':');
  if (parts.length !== 3) {
    return null;
  }
  const [a, b, c] = parts.map(parseInteger);
  return a === undefined ||
    b === undefined ||
    c === undefined ||
    a === null ||
    b === null ||
    c === null
    ? null
    : [a, b, c];
};

const lowerKeys = (headers: Readonly<Record<string, string>>): ReadonlyMap<string, string> =>
  new Map(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));

// An absent header splits into one empty element, which fails the triple parse: a missing state counts 0 used.
const split = (value: string | undefined): readonly string[] => (value ?? '').split(',');

type RuleRead = { readonly windows: readonly ParsedWindow[]; readonly restrictionMs: number };

const readRule = (rule: string, header: (name: string) => string | undefined): RuleRead | null => {
  const limits = header(`x-rate-limit-${rule.toLowerCase()}`);
  if (limits === undefined || limits === '') {
    return null; // a rule the server named but did not describe
  }
  const states = split(header(`x-rate-limit-${rule.toLowerCase()}-state`));
  const windows: ParsedWindow[] = [];
  let restrictionMs = 0;
  split(limits).forEach((part, i) => {
    const limit = parseTriple(part);
    if (limit === null) {
      return;
    }
    const state = parseTriple(states[i] ?? '');
    // The third state component is the restriction served right now, not this tier's penalty.
    restrictionMs = Math.max(restrictionMs, state === null ? 0 : state[2] * 1000);
    windows.push({
      rule: rule === SELF_RULE ? SITE_SELF_RULE : rule,
      max: limit[0],
      periodMs: limit[1] * 1000,
      timeoutMs: limit[2] * 1000,
      used: state === null ? 0 : state[0],
    });
  });
  return { windows, restrictionMs };
};

const readRetryAfter = (raw: string | undefined): number => {
  const seconds = parseInteger((raw ?? '').trim());
  return seconds !== null && seconds > 0 ? seconds * 1000 : 0;
};

/**
 * Reads one answer's rate-limit headers, names case-insensitive. `status` is the HTTP status (a 429 is
 * about pacing on its own). `null` = not an observation: no `X-Rate-Limit-Rules` header and nothing
 * else about pacing (no `Retry-After` above 0, not a 429).
 */
export const parseRateHeaders = (
  headers: Readonly<Record<string, string>>,
  status: number,
): ParsedRate | null => {
  const byName = lowerKeys(headers);
  const header = (name: string): string | undefined => byName.get(name);
  const rules = header('x-rate-limit-rules');
  const retryAfterMs = readRetryAfter(header('retry-after'));
  const tooMany = status === TOO_MANY_REQUESTS;
  if (rules === undefined && retryAfterMs === 0 && !tooMany) {
    return null;
  }
  const reads = split(rules)
    .map((raw) => raw.trim())
    .filter((rule) => rule !== '')
    .map((rule) => readRule(rule, header))
    .filter((read) => read !== null);
  const windows = reads.flatMap((read) => read.windows);
  const restrictionMs = Math.max(0, ...reads.map((read) => read.restrictionMs));
  return {
    windows,
    retryAfterMs,
    restrictionMs,
    aboutPacing: windows.length > 0 || retryAfterMs > 0 || tooMany,
  };
};

// The M3d agent cases' parts (S34 R25, S35 R6, R13, R14): the fixture list, mutation rows, and the parses that read
// a pricer contract with its comment removed (S1 R28), a builds query string, the PoE2 character's body pointer and
// GET /v1/status over status/m1.json.
import type { z } from 'zod';
import { AgentBuildsQuerySchema } from '../src/agent/builds.ts';
import { withoutComment } from '../src/agent/partial.ts';
import { parseWith } from '../src/common/parse.ts';
import type { FixtureRef, MutationRow, PathKey, SchemaCase } from './mutate.ts';

export const FIXTURES = 'packages/contracts/fixtures';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const AGENT: string = `${FIXTURES}/agent`;

/** The agent fixtures M3d copied from the old PoB client (S35 R18's map), each read by agentM3dCases. */
export const AGENT_M3D_FILES = [
  'agent-price-item.json',
  'agent-ninja-prices.json',
  'agent-ninja-prices-poe2.json',
  'agent-item-filters.json',
  'agent-item-filters-poe2.json',
  'agent-character.json',
  'agent-character-poe2.json',
  'agent-builds.json',
] as const;

export const at = (file: string, pointers: readonly string[]): FixtureRef[] =>
  pointers.map((pointer) => ({ file: `${AGENT}/${file}#${pointer}`, label: pointer }));

/** A row setting `value` at `path`; its label names the value. */
export const setAt = (fixture: string, path: readonly PathKey[], value: unknown): MutationRow => ({
  fixture,
  label: [fixture, 'set', path.join('.'), JSON.stringify(value)].join(' '),
  path,
  op: 'set',
  value,
});

/** A row deleting the member at `path`. */
export const dropAt = (fixture: string, path: readonly PathKey[]): MutationRow => ({
  fixture,
  label: [fixture, 'delete', path.join('.')].join(' '),
  path,
  op: 'delete',
});

/** S1 R28: a contract case parses with its `comment` removed. */
export const commentFree =
  (schema: z.ZodType, name: string): SchemaCase['parse'] =>
  (raw) =>
    parseWith(schema, name, withoutComment(raw));

/** A strict case and its partial view over the same fixtures. */
export const casePair = (spec: {
  readonly name: string;
  readonly schema: z.ZodType;
  readonly partial: z.ZodType;
  readonly fixtures: readonly FixtureRef[];
  readonly mutations: readonly MutationRow[];
  readonly partialMutations: readonly MutationRow[];
}): SchemaCase[] => [
  {
    name: spec.name,
    schema: spec.schema,
    parse: commentFree(spec.schema, spec.name),
    fixtures: spec.fixtures,
    mutations: spec.mutations,
  },
  {
    name: `${spec.name}Partial`,
    schema: spec.partial,
    parse: commentFree(spec.partial, `${spec.name}Partial`),
    fixtures: spec.fixtures,
    mutations: spec.partialMutations,
  },
];

/** A ContractViolation whose issues all sit at `path`. */
const rerooted = (
  result: ReturnType<SchemaCase['parse']>,
  path: readonly PathKey[],
): ReturnType<SchemaCase['parse']> =>
  result.ok
    ? result
    : {
        ok: false,
        error: {
          ...result.error,
          issues: result.error.issues.map((i) => ({ ...i, path: [...path] })),
        },
      };

/**
 * A builds ask is a query string, which a fixture pointer cannot name (a string fixture reads as JSON text): the case
 * reads the object holding the asks (the file, an error entry) and parses each ask member, issues at that member.
 */
export const buildsQueryParse: SchemaCase['parse'] = (raw) => {
  const asks = isRecord(raw) ? BUILDS_ASKS.filter((key) => typeof raw[key] === 'string') : [];
  if (!isRecord(raw) || asks.length === 0) {
    return parseWith(AgentBuildsQuerySchema, 'AgentBuildsQuery', raw);
  }
  const parsed = asks.map((key) => {
    const text = String(raw[key]);
    const query = Object.fromEntries(new URLSearchParams(text.slice(1)));
    return rerooted(parseWith(AgentBuildsQuerySchema, 'AgentBuildsQuery', query), [key]);
  });
  return (
    parsed.find((p) => !p.ok) ??
    parsed[0] ??
    parseWith(AgentBuildsQuerySchema, 'AgentBuildsQuery', raw)
  );
};

/** The PoE2 character fixture writes `body` as a pointer to `upstream.character`: the case reads the file whole and resolves it. */
const POE2_BODY_POINTER = '<upstream.character, verbatim>';
export const poe2CharacterParse =
  (schema: z.ZodType, name: string): SchemaCase['parse'] =>
  (raw) => {
    const response = isRecord(raw) ? raw['response'] : undefined;
    const upstream = isRecord(raw) ? raw['upstream'] : undefined;
    const body = isRecord(upstream) ? upstream['character'] : undefined;
    const resolved =
      isRecord(response) && response['body'] === POE2_BODY_POINTER
        ? { ...response, body }
        : response;
    const parsed = parseWith(schema, name, withoutComment(resolved));
    return parsed.ok
      ? parsed
      : {
          ok: false,
          error: {
            ...parsed.error,
            issues: parsed.error.issues.map((i) => ({ ...i, path: ['response', ...i.path] })),
          },
        };
  };

/** GET /v1/status over status/m1.json: the members the agent module adds, unless a row set them. */
const AGENT_COUNTERS = {
  searchesThisHour: 0,
  fetchesThisHour: 0,
  cap: null,
  fetchCap: null,
  characterCallsThisHour: 0,
  characterCap: 20,
} as const;
export const statusV1Parse =
  (schema: z.ZodType, name: string): SchemaCase['parse'] =>
  (raw) => {
    if (!isRecord(raw) || !isRecord(raw['config'])) {
      return parseWith(schema, name, raw);
    }
    const config = raw['config'];
    return parseWith(schema, name, {
      ...raw,
      config: { ...config, league: config['league'] ?? config['poe1League'] ?? '' },
      agent: raw['agent'] ?? AGENT_COUNTERS,
    });
  };

export const BUILDS_LISTS = [
  'response',
  'pobResponse',
  'levelResponse',
  'pageResponse',
  'accountResponse',
  'unchangedResponse',
  'usesOldRowResponse',
  'emptyResponse',
] as const;
const BUILDS_ASKS = [
  'request',
  'pobRequest',
  'levelRequest',
  'pageRequest',
  'accountRequest',
  'unchangedRequest',
  'usesOldRowRequest',
  'emptyRequest',
  'summaryRequest',
] as const;

/** The PoE1 asks of `errors` whose body the schema takes: the door refuses them for what the item is, not its shape. */
const PRICE_POE1_ITEM_ERRORS = [
  'notRare',
  'influenced',
  'veiled',
  'unidentified',
  'synthesised',
  'unknownBase',
  'noLeague',
] as const;

type Member = readonly [readonly PathKey[], unknown];
type Pick = (root: Readonly<Record<string, unknown>>) => Member[];

const entriesOf = (value: unknown): [string, unknown][] =>
  isRecord(value) ? Object.entries(value) : [];

/** `<group>.<key>.<member>` of every entry of a group that holds the member. */
export const groupMembers =
  (group: string, member: string): Pick =>
  (root) =>
    entriesOf(root[group]).flatMap(([key, entry]): Member[] =>
      isRecord(entry) && entry[member] !== undefined ? [[[group, key, member], entry[member]]] : [],
    );

/** The member of one top-level entry, when present. */
const topMember =
  (key: string, member: string): Pick =>
  (root) => {
    const entry = root[key];
    return isRecord(entry) && entry[member] !== undefined ? [[[key, member], entry[member]]] : [];
  };

export const allOf =
  (...picks: readonly Pick[]): Pick =>
  (root) =>
    picks.flatMap((pick) => pick(root));

/** Keeps the members whose value passes `keep`. */
export const only =
  (pick: Pick, keep: (value: unknown) => boolean): Pick =>
  (root) =>
    pick(root).filter(([, value]) => keep(value));

export const isAnswer = (value: unknown): boolean => isRecord(value) && value['ok'] === true;
export const isRefusal = (value: unknown): boolean => isRecord(value) && value['ok'] === false;

/**
 * One fixture ref per file, every picked member parsed under the schema with its `comment` removed (S1 R28), issues at
 * the member's path in the file: a file is decoded once per row, not once per member.
 */
const membersParse =
  (schema: z.ZodType, name: string, pick: Pick): SchemaCase['parse'] =>
  (raw) => {
    const members = isRecord(raw) ? pick(raw) : [];
    if (members.length === 0) {
      return parseWith(schema, name, raw);
    }
    for (const [path, value] of members) {
      const parsed = parseWith(schema, name, withoutComment(value));
      if (!parsed.ok) {
        const issues = parsed.error.issues.map((i) => ({ ...i, path: [...path, ...i.path] }));
        return { ok: false, error: { ...parsed.error, issues } };
      }
    }
    return { ok: true, value: raw };
  };

const wholeFiles = (files: readonly string[]): FixtureRef[] =>
  files.map((file) => ({ file: `${AGENT}/${file}#`, label: file }));

export const membersCase = (spec: {
  readonly name: string;
  readonly schema: z.ZodType;
  readonly pick: Pick;
  readonly files: readonly string[];
  readonly mutations: readonly MutationRow[];
}): SchemaCase => ({
  name: spec.name,
  schema: spec.schema,
  parse: membersParse(spec.schema, spec.name, spec.pick),
  fixtures: wholeFiles(spec.files),
  mutations: spec.mutations,
});

export const PRICE_ASKS: Pick = (root) =>
  allOf(
    (root) =>
      entriesOf(root['cases']).flatMap(([key, entry]): Member[] => {
        const requests = isRecord(entry) ? entry['requests'] : undefined;
        return Array.isArray(requests)
          ? requests.map((request: unknown, i): Member => [['cases', key, 'requests', i], request])
          : [];
      }),
    (root) =>
      groupMembers(
        'errors',
        'request',
      )(root).filter(([path]) => PRICE_POE1_ITEM_ERRORS.some((e) => e === String(path[1]))),
  )(root);
export const CASE_ASKS: Pick = (root) =>
  allOf(groupMembers('cases', 'request'), topMember('emptyStats', 'request'))(root);
export const CASE_ANSWERS: Pick = (root) =>
  allOf(groupMembers('cases', 'response'), topMember('emptyStats', 'response'))(root);
export const ERROR_BODIES: Pick = (root) =>
  allOf(groupMembers('errors', 'body'), groupMembers('errors', 'response'))(root);
export const ITEM_FILES = ['agent-item-filters.json', 'agent-item-filters-poe2.json'] as const;
export const PRICE_ITEM = ['agent-price-item.json'] as const;
export const POE1_ITEM_FILE = 'agent-item-filters.json';
export const POE2_ITEM_FILE = 'agent-item-filters-poe2.json';
export const PRICE_FILE = 'agent-price-item.json';

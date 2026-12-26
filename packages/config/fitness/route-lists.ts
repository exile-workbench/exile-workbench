// TS-MOD-25: a route whose success answer is a list, or carries one at its top level, takes a `limit` its schema caps.
import { isNode, types, type Node } from './route-inputs.ts';

/** One route as the route recorder saw it: its inputs as zod's input JSON Schema, its 2xx answers as output JSON Schema. */
export type ListRoute = {
  readonly route: string;
  readonly inputs: Readonly<Record<string, unknown>>;
  readonly answers: Readonly<Record<string, unknown>>;
};

// The input parts a `limit` may live in.
const LIMIT_PARTS = ['querystring', 'body'] as const;
const BRANCHES = ['anyOf', 'oneOf', 'allOf'] as const;

const branchesOf = (node: Node): readonly Node[] =>
  BRANCHES.flatMap((key) => {
    const list = node[key];
    return Array.isArray(list) ? list.filter(isNode) : [];
  });

// A tuple (`prefixItems` with no `items`) has a fixed length: it is no list.
const isList = (node: Node): boolean =>
  types(node).includes('array') && !('prefixItems' in node && !('items' in node));

/** The top-level list places of one answer: `/` for a list answer, `/<field>` for a list property, through unions. */
const listFieldsOf = (node: Node, path: string): readonly string[] => {
  const own = isList(node) ? [path === '' ? '/' : path] : [];
  const properties = path === '' && isNode(node['properties']) ? node['properties'] : {};
  return [
    ...own,
    ...Object.entries(properties).flatMap(([name, child]) =>
      isNode(child) ? listFieldsOf(child, `/${name}`) : [],
    ),
    ...branchesOf(node).flatMap((branch) => listFieldsOf(branch, path)),
  ];
};

/** The largest cap that counts: a list of more rows is no bounded answer. */
export const LIST_CAP_CEILING = 100_000;

/**
 * The cap of a number node: its `maximum` up to the ceiling, or the largest cap of a union whose every branch is capped.
 * zod 4 writes every `z.int()` with the safe-integer maximum, which the ceiling refuses too.
 */
const capOf = (node: Node): number | null => {
  const own = node['maximum'] ?? node['exclusiveMaximum'];
  if (typeof own === 'number') {
    return own <= LIST_CAP_CEILING ? own : null;
  }
  const caps = branchesOf(node).map(capOf);
  return caps.length > 0 && caps.every((cap): cap is number => cap !== null)
    ? Math.max(...caps)
    : null;
};

/** The `limit` of a route's querystring or body: absent (null), or present with its cap (null when it has none). */
const limitOf = (route: ListRoute): ListRouteRow['limit'] => {
  for (const part of LIMIT_PARTS) {
    const schema = route.inputs[part];
    const limit =
      isNode(schema) && isNode(schema['properties']) ? schema['properties']['limit'] : undefined;
    if (isNode(limit)) {
      return { part, cap: capOf(limit) };
    }
  }
  return null;
};

/** One list route: where its answer carries the list and what limit bounds it. */
export type ListRouteRow = {
  readonly route: string;
  readonly fields: readonly string[];
  readonly limit: { readonly part: string; readonly cap: number | null } | null;
};

/** Every route whose 2xx answer is a list or carries one at its top level. */
export const listRoutes = (routes: readonly ListRoute[]): readonly ListRouteRow[] =>
  routes.flatMap((route) => {
    const fields = [
      ...new Set(
        Object.values(route.answers).flatMap((answer) =>
          isNode(answer) ? listFieldsOf(answer, '') : [],
        ),
      ),
    ];
    return fields.length === 0 ? [] : [{ route: route.route, fields, limit: limitOf(route) }];
  });

type Citation = { readonly file: string; readonly line: number };

/** The `<file>:<line>` words of a text, split on spaces and brackets; a bare `:line` keeps its empty file. */
const citedWords = (why: string): readonly (readonly [string, number])[] =>
  why.split(/[\s(),;]+/u).flatMap((word): (readonly [string, number])[] => {
    const at = word.lastIndexOf(':');
    const line = word.slice(at + 1);
    return at === -1 || !/^\d+$/u.test(line) ? [] : [[word.slice(0, at), Number(line)]];
  });

/** The file:line citations of an exemption's text; a bare `:line` takes the file named before it. */
export const citationsOf = (why: string): readonly Citation[] =>
  citedWords(why).reduce<Citation[]>((found, [file, line]) => {
    const named = file === '' ? found.at(-1)?.file : file;
    return named === undefined ? found : [...found, { file: named, line }];
  }, []);

// TS-MOD-25 exceptions: a list route with no capped `limit` whose answer is bounded by its nature. Each key is a
// route (`<METHOD> <url>`), each value the real bound and the file:line that sets it. A stale entry fails.
const REGISTRY =
  'one row per module or job of the fixed module list MODULES (apps/daemon/src/modules.ts:33), set at build time';
const GGG_BYTES =
  "one answer of the game's site passed through the trade transports, at most 32 MiB: MAX_BODY_BYTES (packages/trade/src/http/own.ts:18, read at :81 and packages/trade/src/http/oauth-transport.ts:61); the list's length is the game's";
const ONE_ITEM =
  'the detail of one priced item, whose request is at most 1 MiB: MAX_PRICE_REQUEST_BYTES (packages/contracts/src/price/request.ts:8); no list grows with stored data';
const FETCH =
  'at most 10 listings, one per asked id: FETCH_MAX_IDS refused above it (apps/daemon/src/modules/trade-proxy/routes.ts:38, :228)';
const BUILDS_DOOR =
  'the agent door reads its raw query itself and declares no querystring schema (apps/daemon/src/modules/agent/builds/route.ts:72), so a schema cap would change the agent contract (TS-MOD-27, the old PoB client fixture copies)';
export const LISTS_BOUNDED_ELSEWHERE: Readonly<Record<string, string>> = {
  'GET /status': REGISTRY,
  'GET /v1/status': REGISTRY,
  'GET /jobs': REGISTRY,
  'GET /v1/plugin-panels':
    'one panel per ready plugin with an overlay panel, at most MAX_PLUGINS = 16 (packages/contracts/src/plugins/panels.ts:35), fixed until a restart',
  'GET /v1/plugins':
    'one row per plugin folder discovery read, at most MAX_PLUGINS = 16 (apps/daemon/src/start/plugins.ts:179), fixed until a restart',
  'GET /settings': `${REGISTRY}: one section per module with settings (apps/daemon/src/modules/settings/routes.ts:121)`,
  'GET /hub/screens': `${REGISTRY}: one row per screen a module registers (apps/daemon/src/modules/hub/screens-route.ts:13)`,
  'GET /bank/identities':
    'one row per transport and own account the daemon started with (apps/daemon/src/modules/bank/index.ts:58), fixed until a restart',
  'GET /hub/data/logs/lines':
    'its count is the querystring `n`, 1..2000 (packages/contracts/src/logs/logs.ts:68), named before TS-MOD-25',
  'GET /trade/fetch/*': FETCH,
  'GET /trade2/fetch/*': FETCH,
  'GET /trade/data/leagues': GGG_BYTES,
  'GET /v1/agent/character': GGG_BYTES,
  'GET /v1/agent/characters': GGG_BYTES,
  'GET /pob/commands':
    'one row per command of the fixed list POB_COMMANDS (packages/pob/src/commands/registry.ts:27), set at build time',
  'GET /pob/status':
    'the names of the files in the builds folder that do not parse: the daemon keeps at most 200 there (packages/pob/src/builds/build-store.ts:10) and writes each by a rename, so a broken one is a fault of the disk',
  'POST /pob/waystone':
    'one row per line of the one copied item text, which boundedItemText caps (packages/contracts/src/price/request.ts:18)',
  'GET /pob/waystone/dangers':
    'one row per modifier of the fixed list WORST_ROLLS (packages/pob/src/waystone/worst-rolls.ts:14), set at build time',
  'POST /price': ONE_ITEM,
  'POST /v1/agent/price/item': ONE_ITEM,
  'POST /vision/read':
    'one row per reward row on the screen, at most 40: MAX_VISION_ROWS (packages/contracts/src/vision/vision.ts:96, :135)',
  'POST /v1/agent/trade/search':
    'at most 10 listings: `top` 1..10 and the answer schema .max(10) (packages/contracts/src/agent/search.ts:100, :196)',
  'POST /v1/agent/ninja/prices':
    'one price per asked item, at most 200 items: MAX_AGENT_NINJA_ITEMS (packages/contracts/src/agent/ninja.ts:10, :57)',
  'POST /v1/agent/item/filters':
    'one row per mod line of one item, at most 64 mods per kind of 16 lines: MAX_MODS_PER_KIND (packages/contracts/src/agent/item-filters.ts:41, :48)',
  'GET /v1/agent/builds': `its limit is 1..500, default 50, parsed by the door (packages/contracts/src/agent/builds.ts:42) and the answer schema .max(500) (:96); ${BUILDS_DOOR}`,
  'GET /v1/agent/builds/summary': `one row per class and main skill among the stored characters, the game's enumerations; ${BUILDS_DOOR}`,
} as const;

export const LIMIT_FIX =
  "Fix: an optional `limit: z.coerce.number().int().min(1).max(n).default(<today's answer size>)` in its querystring (or body) contract schema, or an entry in LISTS_BOUNDED_ELSEWHERE (packages/config/fitness/route-lists.ts) naming the bound and its file:line";

/** TS-MOD-25: every list route takes a schema-capped `limit`, unless `exempt` names it; a stale exemption is named. */
export const unboundedLists = (
  routes: readonly ListRoute[],
  exempt: Readonly<Record<string, string>> = LISTS_BOUNDED_ELSEWHERE,
): readonly string[] => {
  const rows = listRoutes(routes);
  const unbounded = rows.filter((row) => (row.limit?.cap ?? null) === null);
  const named = new Set(unbounded.map((row) => row.route));
  return [
    ...routes.flatMap((route) =>
      Object.entries(route.answers).flatMap(([status, answer]) => {
        const error = isNode(answer) ? answer['x-ew-error'] : undefined;
        return typeof error === 'string'
          ? [
              `TS-MOD-25: ${route.route} answer ${status} has no JSON Schema (${error}). Fix: declare a zod schema zod can convert`,
            ]
          : [];
      }),
    ),
    ...unbounded
      .filter((row) => !Object.hasOwn(exempt, row.route))
      .map(
        (row) =>
          `TS-MOD-25: ${row.route} answers a list at ${row.fields.join(', ')} ${
            row.limit === null
              ? 'and takes no limit'
              : `and its ${row.limit.part} limit has no max of at most ${String(LIST_CAP_CEILING)}`
          }. ${LIMIT_FIX}`,
      ),
    ...Object.keys(exempt)
      .filter((route) => !named.has(route))
      .map(
        (route) =>
          `TS-MOD-25: LISTS_BOUNDED_ELSEWHERE names ${route}, which is no list route without a capped limit. Fix: delete the stale entry`,
      ),
  ];
};

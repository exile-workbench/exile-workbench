// TS-DATA-3: a route input's JSON Schema (zod's `toJSONSchema`, io input) refuses an unknown key, walked node by node.

/** One route input as the route recorder saw it: its JSON Schema, or `{ 'x-ew-error': message }` when zod could not convert it. */
export type RouteInput = {
  readonly route: string;
  readonly part: string;
  readonly schema: unknown;
};

export type Node = Readonly<Record<string, unknown>>;
type Step = readonly [string, unknown];

export const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const types = (node: Node): readonly unknown[] => {
  const type = node['type'];
  return Array.isArray(type) ? type : [type];
};

// Keywords whose value is one sub-schema, a list of them, or a map of them.
const ONE = ['items', 'additionalProperties', 'not', 'propertyNames', 'contains'] as const;
const MANY = ['anyOf', 'oneOf', 'allOf', 'prefixItems'] as const;
const MAP = ['properties', '$defs', 'definitions', 'patternProperties'] as const;

const children = (node: Node): readonly Step[] => [
  ...ONE.map((key): Step => [`/${key}`, node[key]]),
  ...MANY.flatMap((key): Step[] => {
    const list = node[key];
    return Array.isArray(list)
      ? list.map((item: unknown, at: number): Step => [`/${key}/${String(at)}`, item])
      : [];
  }),
  ...MAP.flatMap((key): Step[] => {
    const map = node[key];
    return isNode(map) ? Object.entries(map).map(([name, item]): Step => [`/${name}`, item]) : [];
  }),
];

/** Every schema node under `node` with its path, `node` first. */
const nodesOf = (node: unknown, path: string): readonly (readonly [string, Node])[] =>
  isNode(node)
    ? [[path, node], ...children(node).flatMap(([step, child]) => nodesOf(child, `${path}${step}`))]
    : [];

// A record (`z.record`, keys checked by `propertyNames`) is a map whose keys are data, such as HTTP headers: it
// declares no key, so "an unknown key" does not apply to it. Every other object node must close its keys.
const isRecord = (node: Node): boolean => !('properties' in node) && 'propertyNames' in node;

const isLooseObject = (node: Node): boolean =>
  types(node).includes('object') && !isRecord(node) && node['additionalProperties'] !== false;

const where = (input: RouteInput, path: string): string =>
  `${input.route} ${input.part} at ${path === '' ? '/' : path}`;

/** A schema zod could not convert is a finding: an input the check cannot read never passes. */
const unreadable = (input: RouteInput): readonly string[] => {
  const error = isNode(input.schema) ? input.schema['x-ew-error'] : undefined;
  return typeof error === 'string'
    ? [
        `TS-DATA-3: ${input.route} ${input.part} has no JSON Schema (${error}). Fix: declare a zod schema zod can convert`,
      ]
    : [];
};

// TS-DATA-3 covers our own inputs. The trade proxy's fetch query string is built by the vendored EE2 overlay, which
// adds keys we do not own (apps/daemon/src/modules/trade-proxy/routes.ts, FetchQuery): its root object only.
const NOT_OURS: readonly string[] = [
  'GET /trade/fetch/* querystring at /',
  'GET /trade2/fetch/* querystring at /',
] as const;

// Inputs whose route schema is `z.unknown()` because a later step checks them strictly:
// - PUT /settings/:section names the section in its path; refusalOf (apps/daemon/src/modules/settings/routes.ts:78)
//   parses the body with that section's own schema before the write, 404 on an unknown section, 400 on a refusal.
// - The bank bodies are `bodyOf(parse...)` (apps/daemon/src/modules/bank/routes.ts:79-80), a z.unknown() transform
//   that keeps S1's refusal words: parseObserveBody and parseGrantBody (bank/route-logic.ts:77, :94) parse with the
//   strict BankObserveRequestSchema and BankGrantRequestSchema (packages/contracts/src/bank/routes.ts:48, :71).
// - POST /pob/run names the command in its body; the command parses `args` with its own strict schema and refuses
//   `bad-arguments` (S40 R22). POST /pob/mcp is a JSON-RPC message the MCP SDK checks, its arguments the same way.
const CHECKED_IN_HANDLER: readonly string[] = [
  'PUT /settings/:section body at /',
  'POST /bank/observe body at /',
  'POST /bank/grant body at /',
  'POST /pob/run body at /args/additionalProperties',
  'POST /pob/mcp body at /',
] as const;

// zod writes `{}` for z.unknown, z.any and every part JSON Schema cannot say (z.custom, z.map): such a node accepts
// any value, so no unknown key inside it is ever refused.
const SHAPE_KEYS = ['type', 'enum', 'const', 'anyOf', 'oneOf', 'allOf', '$ref', 'not'] as const;
const isShapeless = (node: Node): boolean => !SHAPE_KEYS.some((key) => key in node);

const LOOSE_FIX = 'keeps an unknown key. Fix: z.strictObject instead of z.object or z.looseObject';
const SHAPELESS_FIX =
  'declares no shape, so no unknown key can be refused. Fix: a z.strictObject or another typed schema';

/** The findings of one node; the `{}` a loose object keeps for its unknown keys is that object's finding, never a second one. */
const findingsOf = (
  input: RouteInput,
  [path, node]: readonly [string, Node],
  parent: Node | undefined,
): readonly string[] => {
  const at = where(input, path);
  if (isLooseObject(node)) {
    return NOT_OURS.includes(at) ? [] : [`TS-DATA-3: ${at} ${LOOSE_FIX}`];
  }
  const keptByLooseParent =
    path.endsWith('/additionalProperties') && parent !== undefined && isLooseObject(parent);
  return isShapeless(node) && !keptByLooseParent && !CHECKED_IN_HANDLER.includes(at)
    ? [`TS-DATA-3: ${at} ${SHAPELESS_FIX}`]
    : [];
};

// TS-MOD-26 exemptions (only the item text and the trade-site bodies carry a bound of their own):
// a string input with no `maxLength` in its schema whose length another step bounds. Each key is a finding's place
// (`<route> <part> at <path>`), each value the real bound and the file:line that sets it. A wildcard (`*`) and a
// querystring are not path parameters: the router's cap never bounds them.
const PARAM_CAP =
  'path parameter of at most 100 characters: the router option maxParamLength (apps/daemon/src/http/server.ts:22, :37), 414 above it';
export const BOUNDED_ELSEWHERE: Readonly<Record<string, string>> = {
  'GET /jobs/:name/runs params at /name': PARAM_CAP,
  'POST /jobs/:name/run params at /name': PARAM_CAP,
  'POST /jobs/:name/stop params at /name': PARAM_CAP,
  'PUT /settings/:section params at /section': PARAM_CAP,
  'GET /trade2/data/:name params at /name': PARAM_CAP,
  'POST /trade2/search/:league params at /league': PARAM_CAP,
  'POST /trade2/exchange/:league params at /league': PARAM_CAP,
  'POST /trade/search/:league params at /league': PARAM_CAP,
  'POST /trade/exchange/:league params at /league': PARAM_CAP,
  'GET /hub/data/logs/lines querystring at /day':
    '10 characters: the anchored pattern ^\\d{4}-\\d{2}-\\d{2}$ (packages/contracts/src/logs/logs.ts:64)',
  'POST /trade/session body at /poesessid':
    'a body of at most 1024 bytes: bodyLimit BODY_LIMIT_BYTES (apps/daemon/src/modules/trade/session-route.ts:16, :73)',
} as const;

// An enum or a const is bounded by its members.
const isUnboundedString = (node: Node): boolean =>
  types(node).includes('string') &&
  node['maxLength'] === undefined &&
  node['enum'] === undefined &&
  node['const'] === undefined;

const isUnboundedArray = (node: Node): boolean =>
  types(node).includes('array') && node['maxItems'] === undefined;

const BOUND_FIX =
  'Fix: .max(n) in its contract schema, or an entry in BOUNDED_ELSEWHERE (packages/config/fitness/route-inputs.ts) naming the bound and its file:line';

/** The place of every unbounded string or array node of the inputs, with what is unbounded there. */
const unboundedPlaces = (inputs: readonly RouteInput[]): readonly (readonly [string, string])[] =>
  inputs.flatMap((input) =>
    nodesOf(input.schema, '').flatMap(([path, node]): (readonly [string, string])[] => [
      ...(isUnboundedString(node)
        ? [[where(input, path), 'a string with no max length'] as const]
        : []),
      ...(isUnboundedArray(node)
        ? [[where(input, path), 'an array with no max count'] as const]
        : []),
    ]),
  );

/**
 * TS-MOD-26: every string node of a route input has a max length and every array node a max count, unless `exempt`
 * names its place with the bound a later step sets. An exemption that matches no unbounded node is stale and named.
 */
export const unboundedInputs = (
  inputs: readonly RouteInput[],
  exempt: Readonly<Record<string, string>> = BOUNDED_ELSEWHERE,
): readonly string[] => {
  const places = unboundedPlaces(inputs);
  const seen = new Set(places.map(([at]) => at));
  return [
    ...inputs.flatMap((input) =>
      unreadable(input).map((line) => line.replace('TS-DATA-3', 'TS-MOD-26')),
    ),
    ...places
      .filter(([at]) => !Object.hasOwn(exempt, at))
      .map(([at, what]) => `TS-MOD-26: ${at} is ${what}. ${BOUND_FIX}`),
    ...Object.keys(exempt)
      .filter((at) => !seen.has(at))
      .map(
        (at) =>
          `TS-MOD-26: BOUNDED_ELSEWHERE names ${at}, which is no unbounded input. Fix: delete the stale entry`,
      ),
  ];
};

/** TS-DATA-3: every object node of a route input that declares keys refuses an unknown one, and every node has a shape. */
export const looseInputs = (inputs: readonly RouteInput[]): readonly string[] =>
  inputs.flatMap((input) => {
    const unread = unreadable(input);
    if (unread.length > 0) {
      return unread;
    }
    // Walked as a list: two nodes may share a path (a property and a $defs entry of one name), both are judged.
    const nodes = nodesOf(input.schema, '');
    const byPath = new Map(nodes);
    return nodes.flatMap(([path, node]) =>
      findingsOf(input, [path, node], byPath.get(path.slice(0, path.lastIndexOf('/')))),
    );
  });

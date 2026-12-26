// @layer e2e. TS-MOD-24: the daemon starts on port 0 with fake deps, Fastify's onRoute list names every route, and a route without its zod schemas fails.
// eslint-disable-next-line no-restricted-imports -- the test builds and removes its own temp data folder
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  loadScaledMs,
  LOOPBACK_TIMEOUT_MS,
  loopbackFetch,
  readFixture,
  spawnTracked,
} from '../testing/index.ts';
import { looseInputs, unboundedInputs, type RouteInput } from './route-inputs.ts';
import { LIMIT_FIX, listRoutes, unboundedLists, type ListRoute } from './route-lists.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DAEMON_DIR = join(ROOT, 'apps/daemon');
const SRC = join(DAEMON_DIR, 'src');
const READY = /daemon\.ready: 127\.0\.0\.1:(\d+)/;
const ROUTE_LINE = /^ROUTE:(.+)$/gm;
const TEST_TIMEOUT_MS = loadScaledMs(40_000);
// A route that reads no body declares none: its answer is the whole contract. Each entry names why: /shutdown and
// /restart answer in their own onRequest, before Fastify parses a body (lifecycle module).
const BODYLESS_POST = /^\/(?:shutdown|restart)$/;
// A route that answers a success declares its 2xx schema, one that only leads elsewhere its 3xx one.
const SUCCESS = /^[23]/;
// A route whose success is no JSON declares neither, its 500 stays required (S14): GET /hub/ and every other Hub
// document answer text/html, a Hub asset its bytes, GET /bus upgrades (101), a plugin's overlay file its bytes (S48 R14).
const NON_JSON_SUCCESS =
  /^GET \/(hub\/|hub\/[\w.-]+\.html|hub\/assets\/[\w.-]+|bus|v1\/plugins\/:name\/overlay\/:hash\/\*)$/;
const HAS_PARAM = /\/:\w+/;
const BODY_METHODS = /^(POST|PUT|PATCH)$/;
// The statuses the onRequest guards answer with on any route: Host 421, Origin 403, X-APT-Token 401.
const GUARD_STATUSES = ['401', '403', '421'] as const;

type SeenRoute = {
  readonly method: string;
  readonly url: string;
  readonly body: boolean;
  readonly params: boolean;
  /** The response status codes the route declares a schema for. */
  readonly response: readonly string[];
  /** Each declared input (params, querystring, body) as zod's input JSON Schema. */
  readonly inputs: Readonly<Record<string, unknown>>;
  /** Each declared 2xx response as zod's output JSON Schema. */
  readonly answers: Readonly<Record<string, unknown>>;
  /** Per guard status: its schema accepts that guard's real body, and it refuses `{ unexpected: true }`. */
  readonly guards: Readonly<
    Record<string, { readonly accepts: boolean; readonly refuses: boolean } | undefined>
  >;
};

const isSeenRoute = (value: unknown): value is SeenRoute =>
  typeof value === 'object' &&
  value !== null &&
  'method' in value &&
  'url' in value &&
  'body' in value &&
  'params' in value &&
  'response' in value &&
  'inputs' in value &&
  typeof value.inputs === 'object' &&
  value.inputs !== null &&
  'answers' in value &&
  typeof value.answers === 'object' &&
  value.answers !== null &&
  'guards' in value &&
  typeof value.guards === 'object' &&
  value.guards !== null;

const inputsOf = (routes: readonly SeenRoute[]): readonly RouteInput[] =>
  routes.flatMap((route) =>
    Object.entries(route.inputs).map(([part, schema]) => ({
      route: `${route.method} ${route.url}`,
      part,
      schema,
    })),
  );

const listRoutesOf = (routes: readonly SeenRoute[]): readonly ListRoute[] =>
  routes.map((route) => ({
    route: `${route.method} ${route.url}`,
    inputs: route.inputs,
    answers: route.answers,
  }));

/** One line per missing schema: a body on a POST/PUT/PATCH, params for a `:param` path, a 2xx response, a 500 response, a 400 response when the route reads a body or params. */
const violations = (routes: readonly SeenRoute[]): readonly string[] =>
  routes.flatMap((route) => {
    const name = `${route.method} ${route.url}`;
    const found: string[] = [];
    if (BODY_METHODS.test(route.method) && !route.body && !BODYLESS_POST.test(route.url)) {
      found.push(`${name}: no body schema`);
    }
    if (HAS_PARAM.test(route.url) && !route.params) {
      found.push(`${name}: no params schema`);
    }
    if (!NON_JSON_SUCCESS.test(name) && !route.response.some((status) => SUCCESS.test(status))) {
      found.push(`${name}: no 2xx response schema`);
    }
    // Default-deny (TS-MOD-24): an error status is declared or the route fails, an absent one is never allowed.
    if (!route.response.includes('500')) {
      found.push(`${name}: no 500 response schema`);
    }
    if ((route.body || route.params) && !route.response.includes('400')) {
      found.push(`${name}: no 400 response schema`);
    }
    // The guards answer before any route (S7 R5, R6): each of their statuses is declared on every route, by a schema
    // that takes the guard's body (else the serializer turns it into a 500) and is no catch-all.
    for (const status of GUARD_STATUSES) {
      const check = route.guards[status];
      if (!route.response.includes(status)) {
        found.push(`${name}: no ${status} guard response schema`);
      } else if (check?.accepts !== true) {
        found.push(`${name}: its ${status} schema refuses the guard's body. Fix: GUARD_REPLIES`);
      } else if (!check.refuses) {
        found.push(`${name}: its ${status} schema accepts any body. Fix: GUARD_REPLIES`);
      }
    }
    return found;
  });

const RECORDER = [
  'const recorder = defineModule({ name: "route-recorder", dependsOn: [], settings: z.strictObject({}), optional: false,',
  '  register: async (ctx) => {',
  '    ctx.routes.addHook("onRoute", (route) => {',
  '      const schema = route.schema ?? {};',
  '      const json = (part) => { try { return z.toJSONSchema(part, { io: "input", unrepresentable: "any" }); } catch (error) { return { "x-ew-error": String(error) }; } };',
  '      const inputs = Object.fromEntries(["params", "querystring", "body"].filter((part) => schema[part] !== undefined).map((part) => [part, json(schema[part])]));',
  '      const answers = Object.fromEntries(Object.entries(schema.response ?? {}).filter(([status]) => status.startsWith("2")).map(([status, part]) => { try { return [status, z.toJSONSchema(part, { io: "output", unrepresentable: "any" })]; } catch (error) { return [status, { "x-ew-error": String(error) }]; } }));',
  '      const parses = (part, body) => typeof part?.safeParse === "function" && part.safeParse(body).success;',
  '      const guardBodies = { "401": UNAUTHORIZED, "403": FORBIDDEN_ORIGIN, "421": MISDIRECTED };',
  '      const guards = Object.fromEntries(Object.entries(guardBodies).map(([status, body]) => { const part = (schema.response ?? {})[status]; return [status, { accepts: parses(part, body), refuses: part !== undefined && !parses(part, { unexpected: true }) }]; }));',
  '      const methods = Array.isArray(route.method) ? route.method : [route.method];',
  '      for (const method of methods) {',
  '        console.log("ROUTE:" + JSON.stringify({ method, url: route.url, body: schema.body !== undefined, params: schema.params !== undefined, response: Object.keys(schema.response ?? {}), inputs, answers, guards }));',
  '      }',
  '    });',
  '    return {};',
  '  } });',
].join('\n');

const script = (dataDir: string, planted: string | null): string => {
  const url = (name: string): string => JSON.stringify(pathToFileURL(join(SRC, name)).href);
  return [
    `import { runMain } from ${url('compose.ts')};`,
    `import { defineModule } from ${url('define-module.ts')};`,
    `import { MODULES } from ${url('modules.ts')};`,
    `import { FORBIDDEN_ORIGIN, MISDIRECTED, UNAUTHORIZED } from ${url('http/guards.ts')};`,
    'import { z } from "zod";',
    RECORDER,
    planted === null ? '' : `const planted = defineModule(${planted});`,
    `const code = await runMain({ argv: ${JSON.stringify(['--data-dir', dataDir, '--port', '0'])}, localAppData: undefined, mainDir: ${JSON.stringify(SRC)}, modules: [recorder, ...MODULES${planted === null ? '' : ', planted'}], build: { version: '0.0.0', revision: 'test' }, trade: { transports: [] }, http: async () => Promise.reject(new Error('no network in tests')), gameData: { dir: ${JSON.stringify(SRC)}, bundleUrl: new URL(${url('no-ee2-core.mjs')}) }, io: { stdout: (t) => { process.stdout.write(t); }, stderr: (t) => { process.stderr.write(t); } } });`,
    'process.exit(code);',
  ].join('\n');
};

describe('fitness: every route has its schemas', () => {
  const folders: string[] = [];

  afterEach(async () => {
    await Promise.all(
      folders.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  // Starts the daemon with fake deps on port 0, reads its route list, stops it through /shutdown.
  const routesOf = async (planted: string | null): Promise<readonly SeenRoute[]> => {
    const dataDir = await mkdtemp(join(tmpdir(), 'ew-route-schema-'));
    folders.push(dataDir);
    const child = spawnTracked(
      process.execPath,
      ['--input-type=module', '-e', script(dataDir, planted)],
      { cwd: DAEMON_DIR, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const out: string[] = [];
    const err: string[] = [];
    child.stdout?.on('data', (chunk: Buffer) => out.push(chunk.toString('utf8')));
    child.stderr?.on('data', (chunk: Buffer) => err.push(chunk.toString('utf8')));
    const exited = new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    const port = await new Promise<number>((resolve, reject) => {
      const check = (): void => {
        const found = READY.exec(out.join(''))?.[1];
        if (found !== undefined) {
          resolve(Number(found));
        }
      };
      child.stdout?.on('data', check);
      exited.then((code) => {
        reject(new Error(`exit ${String(code)} before ready: ${err.join('')}`));
      }, reject);
    });
    const token = await readFile(join(dataDir, 'daemon-token'), 'ascii');
    await loopbackFetch(port, `/shutdown`, {
      signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
      method: 'POST',
      headers: { 'x-apt-token': token },
    });
    expect(await exited, err.join('')).toBe(0);
    return [...out.join('').matchAll(ROUTE_LINE)].flatMap((match): SeenRoute[] => {
      // eslint-disable-next-line no-restricted-properties -- the test reads its own child's JSON lines and narrows them with isSeenRoute
      const parsed: unknown = JSON.parse(match[1] ?? 'null');
      return isSeenRoute(parsed) ? [parsed] : [];
    });
  };

  it(
    'the daemon on port 0 lists its routes and every one declares its schemas',
    async () => {
      const routes = await routesOf(null);

      // A harness that saw no route would pass vacuously: the known routes must be in the list.
      expect(routes.map((route) => `${route.method} ${route.url}`)).toEqual(
        expect.arrayContaining(['GET /status', 'POST /shutdown', 'POST /game/presence']),
      );
      expect(violations(routes)).toEqual([]);
      const inputs = inputsOf(routes);
      // An input list read empty would pass TS-DATA-3 vacuously: the presence report is a known strict object body.
      expect(inputs.map((input) => `${input.route} ${input.part}`)).toEqual(
        expect.arrayContaining(['POST /game/presence body']),
      );
      expect(looseInputs(inputs)).toEqual([]);
      expect(unboundedInputs(inputs)).toEqual([]);
      // TS-MOD-25: list routes are known to the walk (a vacuous pass otherwise), and each takes a capped limit.
      expect(listRoutes(listRoutesOf(routes)).map((row) => row.route)).toEqual(
        expect.arrayContaining(['GET /jobs/:name/runs', 'GET /sales']),
      );
      expect(unboundedLists(listRoutesOf(routes))).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a planted module with a route stripped of its schemas, a route with a loose body and one with an unbounded string and array is named, the real routes are not',
    async () => {
      const routes = await routesOf(
        readFixture('packages/config/fitness/fixtures/every-route-has-schema/unschemed-module.txt'),
      );

      expect(violations(routes)).toEqual([
        'POST /planted/:id: no body schema',
        'POST /planted/:id: no params schema',
        'POST /planted/:id: no 2xx response schema',
        'POST /planted/:id: no 500 response schema',
        'POST /planted/:id: no 401 guard response schema',
        'POST /planted/:id: no 403 guard response schema',
        'POST /planted/:id: no 421 guard response schema',
        'POST /planted-loose: no 401 guard response schema',
        'POST /planted-loose: no 403 guard response schema',
        'POST /planted-loose: no 421 guard response schema',
        'POST /planted-unbounded: no 401 guard response schema',
        'POST /planted-unbounded: no 403 guard response schema',
        'POST /planted-unbounded: no 421 guard response schema',
        'GET /planted-any: its 401 schema accepts any body. Fix: GUARD_REPLIES',
        "GET /planted-apierror: its 401 schema refuses the guard's body. Fix: GUARD_REPLIES",
      ]);
      expect(looseInputs(inputsOf(routes))).toEqual([
        'TS-DATA-3: POST /planted-loose body at / keeps an unknown key. Fix: z.strictObject instead of z.object or z.looseObject',
        'TS-DATA-3: POST /planted-loose body at /inner keeps an unknown key. Fix: z.strictObject instead of z.object or z.looseObject',
      ]);
      // TS-MOD-26: the planted unbounded string and array are named, the real routes with their exemptions are not.
      const boundFix =
        'Fix: .max(n) in its contract schema, or an entry in BOUNDED_ELSEWHERE (packages/config/fitness/route-inputs.ts) naming the bound and its file:line';
      expect(unboundedInputs(inputsOf(routes))).toEqual([
        `TS-MOD-26: POST /planted-unbounded body at /text is a string with no max length. ${boundFix}`,
        `TS-MOD-26: POST /planted-unbounded body at /list is an array with no max count. ${boundFix}`,
      ]);
      // TS-MOD-25: the planted list with an uncapped limit and the page with none are named, the capped one and the
      // real routes are not.
      expect(unboundedLists(listRoutesOf(routes))).toEqual([
        `TS-MOD-25: GET /planted-list answers a list at / and its querystring limit has no max of at most 100000. ${LIMIT_FIX}`,
        `TS-MOD-25: GET /planted-page answers a list at /items and takes no limit. ${LIMIT_FIX}`,
      ]);
    },
    TEST_TIMEOUT_MS,
  );
});

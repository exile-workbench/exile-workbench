// @layer unit. TS-MOD-25: the list-route walk names every route whose 2xx answer is a list, or carries one at its top level, and takes no schema-capped limit, on JSON Schemas shaped as zod 4's toJSONSchema writes them; an exemption passes its route only, and a stale one is named.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { sourcesUnder } from './file-names.ts';
import {
  citationsOf,
  LIMIT_FIX,
  LIST_CAP_CEILING,
  LISTS_BOUNDED_ELSEWHERE,
  listRoutes,
  unboundedLists,
  type ListRoute,
} from './route-lists.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const fix = LIMIT_FIX;
const NONE: Readonly<Record<string, string>> = {} as const;
const item = {
  type: 'object',
  properties: { id: { type: 'string' } },
  additionalProperties: false,
} as const;
const list = { type: 'array', items: item } as const;
const page = (field: string): unknown => ({
  type: 'object',
  properties: { ok: { type: 'boolean', const: true }, [field]: list },
  required: ['ok', field],
  additionalProperties: false,
});
const query = (limit: unknown): unknown => ({
  type: 'object',
  properties: { limit },
  additionalProperties: false,
});
const route = (
  name: string,
  answer: unknown,
  inputs: Readonly<Record<string, unknown>> = {},
): ListRoute => ({ route: name, inputs, answers: { '200': answer } });

describe('fitness: list routes are bounded', () => {
  it('a list answer and a top-level list field with no capped limit are named, a capped limit in the querystring or body passes', () => {
    const routes = [
      route('GET /bare', list),
      route('GET /page', page('items')),
      route('GET /uncapped', list, { querystring: query({ type: 'integer', minimum: 1 }) }),
      route('GET /capped', page('rows'), {
        querystring: query({ type: 'integer', minimum: 1, maximum: 100, default: 20 }),
      }),
      route('POST /body', list, { body: query({ type: 'integer', maximum: 50 }) }),
      route('GET /union', { anyOf: [page('items'), { type: 'object', properties: {} }] }),
      // zod 4 writes z.int() with the safe-integer maximum: that is no cap.
      route('GET /int', list, {
        querystring: query({ type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
      }),
      // A cap over the ceiling caps nothing a caller would notice; the ceiling itself passes.
      route('GET /huge', list, {
        querystring: query({ type: 'integer', maximum: LIST_CAP_CEILING + 1 }),
      }),
      route('GET /ceiling', list, {
        querystring: query({ type: 'integer', maximum: LIST_CAP_CEILING }),
      }),
    ];

    expect(unboundedLists(routes, NONE)).toEqual([
      `TS-MOD-25: GET /bare answers a list at / and takes no limit. ${fix}`,
      `TS-MOD-25: GET /page answers a list at /items and takes no limit. ${fix}`,
      `TS-MOD-25: GET /uncapped answers a list at / and its querystring limit has no max of at most 100000. ${fix}`,
      `TS-MOD-25: GET /union answers a list at /items and takes no limit. ${fix}`,
      `TS-MOD-25: GET /int answers a list at / and its querystring limit has no max of at most 100000. ${fix}`,
      `TS-MOD-25: GET /huge answers a list at / and its querystring limit has no max of at most 100000. ${fix}`,
    ]);
    expect(listRoutes(routes).find((row) => row.route === 'GET /capped')).toEqual({
      route: 'GET /capped',
      fields: ['/rows'],
      limit: { part: 'querystring', cap: 100 },
    });
  });

  it('an object answer, a nested list, a tuple and a non-2xx list are no list routes', () => {
    const nested = {
      type: 'object',
      properties: { build: { type: 'object', properties: { mods: list } } },
    };
    const tuple = { type: 'array', prefixItems: [item, item] };
    const routes: readonly ListRoute[] = [
      route('GET /one', item),
      route('GET /nested', nested),
      route('GET /tuple', tuple),
      { route: 'GET /error', inputs: {}, answers: {} },
    ];

    expect(listRoutes(routes)).toEqual([]);
  });

  it('an exemption passes its own route only, and an exemption whose route is gone or now capped is named stale', () => {
    const exempt = {
      'GET /fixed': 'six leagues',
      'GET /gone': 'six leagues',
      'GET /capped': 'six leagues',
    };
    const capped = { querystring: query({ type: 'integer', maximum: 10 }) };
    const routes = [
      route('GET /fixed', list),
      route('GET /other', list),
      route('GET /capped', list, capped),
    ];

    expect(unboundedLists(routes, exempt)).toEqual([
      `TS-MOD-25: GET /other answers a list at / and takes no limit. ${fix}`,
      'TS-MOD-25: LISTS_BOUNDED_ELSEWHERE names GET /gone, which is no list route without a capped limit. Fix: delete the stale entry',
      'TS-MOD-25: LISTS_BOUNDED_ELSEWHERE names GET /capped, which is no list route without a capped limit. Fix: delete the stale entry',
    ]);
  });

  it('an answer zod could not convert is named, never passed', () => {
    expect(unboundedLists([route('GET /x', { 'x-ew-error': 'Error: no' })], NONE)).toEqual([
      'TS-MOD-25: GET /x answer 200 has no JSON Schema (Error: no). Fix: declare a zod schema zod can convert',
    ]);
  });

  it('a citation is a repo path and line, a bare :line takes the path before it, and a bare file name is no path', () => {
    expect(citationsOf('(a/b.ts:3, read at :7 and c.ts:9)')).toEqual([
      { file: 'a/b.ts', line: 3 },
      { file: 'a/b.ts', line: 7 },
      { file: 'c.ts', line: 9 },
    ]);
  });

  it('every exemption cites its real bound by repo path and a line that exists in that file', () => {
    const lineCounts = new Map(
      sourcesUnder(ROOT).map(({ path, text }) => [path, text.split('\n').length]),
    );
    const missing = Object.entries(LISTS_BOUNDED_ELSEWHERE).flatMap(([route, why]) => {
      const cited = citationsOf(why);
      return cited.length === 0
        ? [`${route}: no file:line`]
        : cited.flatMap(({ file, line }) => {
            const lines = lineCounts.get(file);
            if (lines === undefined) {
              return [`${route}: ${file} is no source under apps or packages`];
            }
            return line >= 1 && line <= lines
              ? []
              : [`${route}: ${file}:${String(line)} is past its ${String(lines)} lines`];
          });
    });
    expect(missing).toEqual([]);
  });
});

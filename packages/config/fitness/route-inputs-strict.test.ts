// @layer unit. TS-DATA-3: the route-input walk names every object node that keeps an unknown key, on JSON Schemas shaped as zod 4's toJSONSchema writes them.
import { describe, expect, it } from 'vitest';
import { looseInputs, type RouteInput } from './route-inputs.ts';

const STRICT = {
  type: 'object',
  properties: { a: { type: 'string' } },
  additionalProperties: false,
} as const;
// z.object strips an unknown key and writes no additionalProperties; z.looseObject writes `{}`.
const STRIPPING = { type: 'object', properties: { a: { type: 'string' } } } as const;
const LOOSE = { type: 'object', properties: {}, additionalProperties: {} } as const;
const RECORD = {
  type: 'object',
  propertyNames: { type: 'string' },
  additionalProperties: { type: 'string' },
} as const;

const input = (schema: unknown, route = 'POST /x'): RouteInput => ({ route, part: 'body', schema });
const fix = 'keeps an unknown key. Fix: z.strictObject instead of z.object or z.looseObject';

describe('fitness: route inputs are strict', () => {
  it('a stripping and a loose root object are each named, a strict one and a record of headers pass', () => {
    expect(
      looseInputs([input(STRIPPING), input(LOOSE, 'GET /y'), input(STRICT), input(RECORD)]),
    ).toEqual([`TS-DATA-3: POST /x body at / ${fix}`, `TS-DATA-3: GET /y body at / ${fix}`]);
  });

  it('a loose object under a property, an array item, a union branch, a nullable type list and a $defs entry is named by its path', () => {
    const schema = {
      ...STRICT,
      properties: {
        a: STRIPPING,
        list: { type: 'array', items: LOOSE },
        either: { anyOf: [STRICT, STRIPPING] },
        maybe: { type: ['object', 'null'], properties: {} },
      },
      $defs: { Shared: LOOSE },
    };

    expect(looseInputs([input(schema)])).toEqual([
      `TS-DATA-3: POST /x body at /a ${fix}`,
      `TS-DATA-3: POST /x body at /list/items ${fix}`,
      `TS-DATA-3: POST /x body at /either/anyOf/1 ${fix}`,
      `TS-DATA-3: POST /x body at /maybe ${fix}`,
      `TS-DATA-3: POST /x body at /Shared ${fix}`,
    ]);
  });

  it('an input that declares no shape (z.unknown, z.any, z.custom, z.map all write {}) is named at the root and under a property, a loose object is named once, and the settings PUT body passes', () => {
    const shapeless =
      'declares no shape, so no unknown key can be refused. Fix: a z.strictObject or another typed schema';
    const nested = { ...STRICT, properties: { a: { type: 'string' }, blob: {} } };
    const record = { ...RECORD, additionalProperties: {} };

    expect(
      looseInputs([
        input({}),
        input(nested, 'POST /n'),
        input(LOOSE, 'POST /l'),
        input(record, 'POST /r'),
        input({}, 'PUT /settings/:section'),
        input({ anyOf: [STRICT, { type: 'null' }] }, 'POST /u'),
        input({ type: 'string', const: 'a' }, 'POST /c'),
      ]),
    ).toEqual([
      `TS-DATA-3: POST /x body at / ${shapeless}`,
      `TS-DATA-3: POST /n body at /blob ${shapeless}`,
      `TS-DATA-3: POST /l body at / ${fix}`,
      `TS-DATA-3: POST /r body at /additionalProperties ${shapeless}`,
    ]);
  });

  it('an input zod could not convert is named, never passed', () => {
    expect(
      looseInputs([input({ 'x-ew-error': 'Error: Transforms cannot be represented' })]),
    ).toEqual([
      'TS-DATA-3: POST /x body has no JSON Schema (Error: Transforms cannot be represented). Fix: declare a zod schema zod can convert',
    ]);
  });

  it('the EE2-built fetch query string passes at its root only: a loose object inside it is still named', () => {
    const query = { ...LOOSE, properties: { nested: STRIPPING } };
    const fetchQuery = (route: string): RouteInput => ({
      route,
      part: 'querystring',
      schema: query,
    });

    expect(
      looseInputs([
        fetchQuery('GET /trade/fetch/*'),
        fetchQuery('GET /trade2/fetch/*'),
        fetchQuery('GET /other/*'),
      ]),
    ).toEqual([
      `TS-DATA-3: GET /trade/fetch/* querystring at /nested ${fix}`,
      `TS-DATA-3: GET /trade2/fetch/* querystring at /nested ${fix}`,
      `TS-DATA-3: GET /other/* querystring at / ${fix}`,
      `TS-DATA-3: GET /other/* querystring at /nested ${fix}`,
    ]);
  });
});

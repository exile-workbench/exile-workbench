// @layer unit. TS-MOD-26: the route-input walk names every string with no max length and every array with no max count, on JSON Schemas shaped as zod 4's toJSONSchema writes them; an exemption passes its place only, and a stale one is named.
import { describe, expect, it } from 'vitest';
import { BOUNDED_ELSEWHERE, unboundedInputs, type RouteInput } from './route-inputs.ts';

const input = (schema: unknown, route = 'POST /x', part = 'body'): RouteInput => ({
  route,
  part,
  schema,
});
const fix =
  'Fix: .max(n) in its contract schema, or an entry in BOUNDED_ELSEWHERE (packages/config/fitness/route-inputs.ts) naming the bound and its file:line';
const NONE: Readonly<Record<string, string>> = {} as const;

describe('fitness: boundary inputs are bounded', () => {
  it('a string and an array with no bound are named by their path, a bounded string, an enum, a const and a bounded array pass', () => {
    const schema = {
      type: 'object',
      properties: {
        text: { type: 'string' },
        short: { type: 'string', maxLength: 10 },
        kind: { type: 'string', enum: ['a', 'b'] },
        fixed: { type: 'string', const: 'a' },
        list: { type: 'array', items: { type: 'string', maxLength: 5 } },
        few: { type: 'array', maxItems: 3, items: { type: 'string' } },
        maybe: { type: ['string', 'null'] },
        either: { anyOf: [{ type: 'string', maxLength: 4 }, { type: 'string' }] },
      },
      additionalProperties: false,
    };

    expect(
      unboundedInputs([input(schema), input({ type: 'string' }, 'GET /y', 'params')], NONE),
    ).toEqual([
      `TS-MOD-26: POST /x body at /text is a string with no max length. ${fix}`,
      `TS-MOD-26: POST /x body at /list is an array with no max count. ${fix}`,
      `TS-MOD-26: POST /x body at /few/items is a string with no max length. ${fix}`,
      `TS-MOD-26: POST /x body at /maybe is a string with no max length. ${fix}`,
      `TS-MOD-26: POST /x body at /either/anyOf/1 is a string with no max length. ${fix}`,
      `TS-MOD-26: GET /y params at / is a string with no max length. ${fix}`,
    ]);
  });

  it('an exemption passes its own place only, and an exemption whose place is gone or now bounded is named stale', () => {
    const exempt = {
      'GET /y params at /name': 'param limit 100',
      'GET /gone params at /id': 'param limit 100',
      'GET /y params at /short': 'param limit 100',
    };
    const params = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        other: { type: 'string' },
        short: { type: 'string', maxLength: 9 },
      },
      additionalProperties: false,
    };

    expect(unboundedInputs([input(params, 'GET /y', 'params')], exempt)).toEqual([
      `TS-MOD-26: GET /y params at /other is a string with no max length. ${fix}`,
      'TS-MOD-26: BOUNDED_ELSEWHERE names GET /gone params at /id, which is no unbounded input. Fix: delete the stale entry',
      'TS-MOD-26: BOUNDED_ELSEWHERE names GET /y params at /short, which is no unbounded input. Fix: delete the stale entry',
    ]);
  });

  it('an input zod could not convert is named, never passed', () => {
    expect(unboundedInputs([input({ 'x-ew-error': 'Error: no' })], NONE)).toEqual([
      'TS-MOD-26: POST /x body has no JSON Schema (Error: no). Fix: declare a zod schema zod can convert',
    ]);
  });

  it('every exemption names its real bound with a file:line', () => {
    const entries = Object.entries(BOUNDED_ELSEWHERE);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.filter(([, why]) => !/\.ts:\d+/.test(why))).toEqual([]);
  });
});

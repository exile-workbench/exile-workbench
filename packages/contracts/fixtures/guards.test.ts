// @layer module. S1 contract-wide guards: AC1 (every parse function refuses bad input as a contract ResultErr, never a throw),
// AC2 (loose GGG answers keep unknown members, strict PriceAnswer refuses one, loose bank bodies pass one) and AC25
// (every exported schema has a passing fixture and a passing mutation row in all-cases.ts).
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseBankGrantRequest } from '../src/bank/routes.ts';
import { parseJsonText } from '../src/json.ts';
import { parsePriceAnswer } from '../src/price/answer.ts';
import { parseTrade2Fetch } from '../src/trade2/fetch.ts';
import { allCases } from './all-cases.ts';
import { runCase, type RowOutcome, type SchemaCase } from './mutate.ts';
import {
  FAMILY_INDEXES,
  exportedSchemas,
  listSchemas,
  type NamedSchema,
} from './write-snapshots.ts';

const FIXTURES = 'packages/contracts/fixtures';

const json = (text: string, where: string): unknown => {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    throw new Error(`${where} is not JSON: ${parsed.error}`);
  }
  return parsed.value;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const record = (value: unknown, where: string): Record<string, unknown> => {
  if (!isRecord(value)) {
    throw new Error(`${where} is not an object`);
  }
  return value;
};

const list = (value: unknown, where: string): readonly unknown[] => {
  if (!Array.isArray(value)) {
    throw new Error(`${where} is not an array`);
  }
  const items: readonly unknown[] = value;
  return items;
};

/** Follows `path` through nested objects. */
const at = (value: unknown, path: readonly string[]): Record<string, unknown> =>
  path.reduce((v, key) => record(record(v, key)[key], key), record(value, 'root'));

// ---- AC1 ----

type ParseFunction = {
  readonly name: string;
  readonly text: boolean;
  readonly call: (raw: unknown) => unknown;
};

const BAD_INPUTS: readonly (readonly [string, unknown])[] = [
  ['undefined', undefined],
  ['a number', 7],
  ['an array', [1, 'x']],
  ['a string', 'text'],
] as const;

// A text-taking parser gets each bad input as the text a door would read.
const BAD_TEXTS: readonly (readonly [string, string])[] = [
  ['undefined', 'undefined'],
  ['a number', '7'],
  ['an array', '[1,"x"]'],
  ['a string', 'text'],
] as const;

const probeSchema = (): z.ZodType => z.strictObject({ probe: z.literal(true) });

const apply = (fn: unknown, args: readonly unknown[]): unknown => {
  if (typeof fn !== 'function') {
    throw new Error('not a function');
  }
  const out: unknown = Reflect.apply(fn, undefined, args);
  return out;
};

// The generic parsers take a schema: each runs over a probe schema. Every other parse function takes the one raw value.
const GENERIC_ARGS: Readonly<Record<string, (raw: unknown) => readonly unknown[]>> = {
  parseWith: (raw) => [probeSchema(), 'Probe', raw],
  parseTrade2Answer: (raw) => [probeSchema(), 'Probe', raw],
  parseJson: (raw) => [raw, probeSchema(), 'Probe'],
} as const;

const toParseFunction = ([name, fn]: readonly [string, unknown]): ParseFunction[] => {
  if (!name.startsWith('parse') || typeof fn !== 'function') {
    return [];
  }
  const generic = GENERIC_ARGS[name];
  if (generic !== undefined) {
    return [{ name, text: name === 'parseJson', call: (raw) => apply(fn, generic(raw)) }];
  }
  if (fn.length !== 1) {
    throw new Error(`${name}: an unknown parse signature, add it to GENERIC_ARGS`);
  }
  return [{ name, text: name.endsWith('Text'), call: (raw) => apply(fn, [raw]) }];
};

const parseFunctions = (): ParseFunction[] =>
  Object.values(FAMILY_INDEXES).flatMap((index) => Object.entries(index).flatMap(toParseFunction));

const isContractRefusal = (result: unknown): boolean =>
  isRecord(result) &&
  result['ok'] === false &&
  isRecord(result['error']) &&
  result['error']['kind'] === 'contract';

const outcomeOf = (parser: ParseFunction, input: unknown): string => {
  try {
    const result = parser.call(input);
    return isContractRefusal(result) ? 'refused' : `answered ${JSON.stringify(result)}`;
  } catch (error) {
    return `threw ${String(error)}`;
  }
};

const refusalProblems = (parser: ParseFunction): string[] =>
  (parser.text ? BAD_TEXTS : BAD_INPUTS).flatMap(([label, input]) => {
    const outcome = outcomeOf(parser, input);
    return outcome === 'refused' ? [] : [`${parser.name}(${label}) ${outcome}`];
  });

// ---- AC25 ----

/** Every exported schema without a passing fixture or a passing mutation row, and every failing row, by name. */
const coverageGaps = (
  schemas: readonly NamedSchema[],
  cases: readonly SchemaCase[],
  outcomes: ReadonlyMap<SchemaCase, readonly RowOutcome[]>,
): string[] =>
  schemas.flatMap(({ name, schema }) => {
    const rows = cases.filter((c) => c.schema === schema).flatMap((c) => outcomes.get(c) ?? []);
    const failing = rows
      .filter((r) => !r.passed)
      .map((r) => `${name}: ${r.row} ${r.label} ${r.detail}`);
    const fixture = rows.some((r) => r.row === 'fixture' && r.passed);
    const mutation = rows.some((r) => r.row === 'mutation' && r.passed);
    return [
      ...(fixture ? [] : [`${name}: no passing fixture`]),
      ...(mutation ? [] : [`${name}: no passing mutation row`]),
      ...failing,
    ];
  });

describe('parse functions', () => {
  it('every parse function returns a contract ResultErr for undefined, a number, an array and a string and never throws', () => {
    const parsers = parseFunctions();
    expect(parsers.map((p) => p.name)).toEqual(
      expect.arrayContaining([
        'parsePriceRun',
        'parsePriceRequestText',
        'parseTrade2Fetch',
        'parseWith',
        'parseJson',
      ]),
    );
    expect(parsers.flatMap(refusalProblems)).toEqual([]);
    // The check itself: a parser that answers ok, and one that throws, are both reported.
    const lax: ParseFunction = {
      name: 'lax',
      text: false,
      call: (raw) => ({ ok: true, value: raw }),
    };
    const throwing: ParseFunction = {
      name: 'throwing',
      text: false,
      call: () => {
        throw new Error('boom');
      },
    };
    expect(refusalProblems(lax)).toHaveLength(4);
    expect(refusalProblems(throwing)[0]).toBe('throwing(undefined) threw Error: boom');
  });
});

describe('loose and strict', () => {
  it('unknown members survive in fetch at root, listing and item, fail PriceAnswer at their path, and fail BankGrantRequest at their path', () => {
    const wrapper = record(
      json(readFixture(`${FIXTURES}/trade2/f/fetch-securable.json`), 'fetch-securable'),
      'fetch-securable',
    );
    const body = record(json(String(wrapper['body']), 'fetch-securable body'), 'body');
    const [entry, ...others] = list(body['result'], 'result');
    const listing = at(entry, ['listing']);
    const item = at(entry, ['item']);
    const grown = {
      ...body,
      rootExtra: 1,
      result: [
        {
          ...record(entry, 'entry'),
          listing: { ...listing, listingExtra: 2 },
          item: { ...item, itemExtra: 3 },
        },
        ...others,
      ],
    };
    const fetched = parseTrade2Fetch(grown);
    expect(fetched.ok).toBe(true);
    const kept = record(fetched.ok ? fetched.value : undefined, 'fetched');
    const [keptEntry] = list(kept['result'], 'kept result');
    expect(kept['rootExtra']).toBe(1);
    expect(at(keptEntry, ['listing'])['listingExtra']).toBe(2);
    expect(at(keptEntry, ['item'])['itemExtra']).toBe(3);

    const page = json(readFixture(`${FIXTURES}/price/page-price-item-poe2.json`), 'page');
    const ring = at(page, ['cases', 'ringExalted', 'response']);
    expect(parsePriceAnswer(ring).ok).toBe(true);
    const refused = parsePriceAnswer({ ...ring, answerExtra: true });
    expect(refused.ok).toBe(false);
    const issues = refused.ok ? [] : refused.error.issues;
    expect(issues).toHaveLength(1);
    expect(issues[0]?.path).toEqual(['answerExtra']);
    expect(issues[0]?.message).toContain('answerExtra');

    const grant = json(readFixture(`${FIXTURES}/bank/grant-click.json`), 'grant-click');
    const granted = parseBankGrantRequest({ ...at(grant, ['request']), requestExtra: 'x' });
    expect(granted.ok).toBe(false);
    expect(granted.ok ? [] : granted.error.issues.map((issue) => issue.path)).toEqual([
      ['requestExtra'],
    ]);
  });
});

describe('case coverage', () => {
  it('every exported schema has a passing fixture and a mutation row and one without fails by name', () => {
    const schemas = exportedSchemas();
    expect(schemas.length).toBeGreaterThan(40);
    const cases = allCases();
    const outcomes = new Map(cases.map((c) => [c, runCase(c)] as const));
    expect(coverageGaps(schemas, cases, outcomes)).toEqual([]);

    // A schema exported with no case fails by name, and so does one whose only mutation row is not refused.
    const orphan = listSchemas({ extra: { OrphanSchema: z.strictObject({ a: z.string() }) } });
    expect(coverageGaps(orphan, cases, outcomes)).toEqual([
      'Orphan: no passing fixture',
      'Orphan: no passing mutation row',
    ]);
    const [named] = schemas;
    if (named === undefined) {
      throw new Error('no exported schema');
    }
    const lone: SchemaCase = {
      name: 'lone',
      schema: named.schema,
      parse: () => ({ ok: true, value: null }),
      fixtures: [],
      mutations: [],
    };
    const ok: RowOutcome = {
      schemaCase: 'lone',
      row: 'fixture',
      label: 'f',
      passed: true,
      detail: '',
    };
    const parsedMutation: RowOutcome = { ...ok, row: 'mutation', label: 'm', passed: false };
    expect(coverageGaps([named], [lone], new Map([[lone, [ok, parsedMutation]]]))).toEqual([
      `${named.name}: no passing mutation row`,
      `${named.name}: mutation m `,
    ]);
  });
});

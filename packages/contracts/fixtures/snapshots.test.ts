// @layer unit. S1 R24 / AC24: every exported schema's JSON Schema equals its committed snapshot byte for byte, a schema
// without a snapshot fails by name, and a narrowed PriceRun with an unchanged PRICE_RUN_VERSION fails the version test.
// The changed and missing cases run on in-memory copies, never on the committed files.
import { readFixture } from '@exile-workbench/config/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CurrencyIdSchema } from '../src/common/ids.ts';
import { parseJsonText } from '../src/json.ts';
import { BandSchema } from '../src/price/shared.ts';
import { allCases } from './all-cases.ts';
import {
  currentVersionFile,
  demandedSnapshots,
  exportedSchemas,
  jsonSchemaOf,
  narrowings,
  printJson,
  readStoredSnapshots,
  readVersionFile,
  snapshotDrift,
  snapshotTexts,
  VERSION_FILE,
  versionProblems,
  WIDENED_PATTERNS,
  type VersionFile,
} from './write-snapshots.ts';

/** Every string of a JSON value, member names included, a string holding JSON (a recording's body) walked too. */
const stringsOf = (value: unknown): string[] => {
  if (typeof value === 'string') {
    const inner = /^\s*[[{]/.test(value) ? parseJsonText(value) : null;
    return inner?.ok === true ? [value, ...stringsOf(inner.value)] : [value];
  }
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value;
    return items.flatMap(stringsOf);
  }
  return isRecord(value) ? Object.entries(value).flatMap(([k, v]) => [k, ...stringsOf(v)]) : [];
};

/** Every string of every committed fixture file a SchemaCase reads, whole files, deduplicated. */
const fixtureStrings = (): string[] => {
  const files = new Set(
    allCases().flatMap((c) => c.fixtures.map((f) => f.file.split('#')[0] ?? '')),
  );
  return [
    ...new Set(
      [...files].flatMap((file) => {
        const parsed = parseJsonText(readFixture(file));
        if (!parsed.ok) {
          throw new Error(`${file} is not JSON: ${parsed.error}`);
        }
        return stringsOf(parsed.value);
      }),
    ),
  ];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const record = (value: unknown, where: string): Record<string, unknown> => {
  if (!isRecord(value)) {
    throw new Error(`${where} is not an object`);
  }
  return value;
};

/** A copy of a PriceRun JSON Schema with `member` removed from its properties and its required list. */
const withoutMember = (schema: unknown, member: string): Record<string, unknown> => {
  const root = record(schema, 'PriceRun schema');
  const properties = Object.fromEntries(
    Object.entries(record(root['properties'], 'properties')).filter(([k]) => k !== member),
  );
  const listed: unknown = root['required'];
  const required = Array.isArray(listed) ? listed.filter((k) => k !== member) : [];
  return { ...root, properties, required };
};

/** A copy with one optional member added. */
const withOptional = (schema: unknown, member: string): Record<string, unknown> => {
  const root = record(schema, 'PriceRun schema');
  return {
    ...root,
    properties: { ...record(root['properties'], 'properties'), [member]: { type: 'string' } },
  };
};

describe('snapshots', () => {
  it('a changed schema, a missing snapshot and a narrowed PriceRun with an unchanged PRICE_RUN_VERSION each fail naming the schema', () => {
    // The committed tree: every snapshot regenerated equals its file, and the version file holds no narrowing.
    const stored = readStoredSnapshots();
    const demanded = demandedSnapshots();
    expect(snapshotDrift(demanded, stored)).toEqual([]);
    const storedVersion = readVersionFile(stored.get(VERSION_FILE) ?? '');
    if (!storedVersion.ok) {
      throw new Error(storedVersion.error);
    }
    const current = currentVersionFile();
    expect(versionProblems(storedVersion.value, current)).toEqual([]);

    // A changed schema fails naming it.
    const changed = snapshotTexts(
      exportedSchemas().map((s) =>
        s.schema === BandSchema
          ? { name: s.name, schema: z.strictObject({ low: z.number(), high: z.string() }) }
          : s,
      ),
    );
    changed.set(VERSION_FILE, printJson(current));
    expect(snapshotDrift(changed, stored)).toEqual([
      'Band.json: the schema changed and its snapshot was not regenerated',
    ]);

    // A schema without a snapshot fails naming it, and a snapshot without a schema too.
    const missing = new Map(stored);
    missing.delete('PriceRun.json');
    missing.set('Gone.json', '{}\n');
    expect(snapshotDrift(demanded, missing)).toEqual([
      'Gone.json: a snapshot without an exported schema',
      'PriceRun.json: no snapshot',
    ]);

    // A narrowed PriceRun with the same version fails naming PriceRun and the member; a bump or a widening passes.
    const narrowed: VersionFile = {
      ...current,
      priceRun: withoutMember(current.priceRun, 'runId'),
    };
    const problems = versionProblems(current, narrowed);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^PriceRun: PriceRun\.runId was removed/);
    expect(versionProblems(current, { ...narrowed, version: current.version + 1 })).toEqual([]);
    expect(
      versionProblems(current, { ...current, priceRun: withOptional(current.priceRun, 'note') }),
    ).toEqual([]);
  });

  it('the narrowing walk flags a removed, newly required, closed or narrowed-type member and passes a widening', () => {
    const json = (schema: z.ZodType): unknown => z.toJSONSchema(schema, { io: 'input' });
    const before = z.looseObject({
      a: z.string(),
      b: z.number().exactOptional(),
      c: z.enum(['x', 'y']),
      d: z.array(z.strictObject({ e: z.int() })).nullable(),
    });
    expect(narrowings(json(before), json(before), 'T')).toEqual([]);
    const after = z.strictObject({
      b: z.number(),
      c: z.enum(['x']),
      d: z.array(z.strictObject({ e: z.string() })).nullable(),
    });
    expect(narrowings(json(before), json(after), 'T')).toEqual([
      'T.a was removed',
      'T.c no longer accepts const:string:"y"',
      'T.d[items].e no longer accepts type:integer',
      'T.b became required',
      'T now refuses unknown members',
    ]);
    const widened = before.extend({ c: z.string(), f: z.boolean().exactOptional() });
    expect(narrowings(json(before), json(widened), 'T')).toEqual([]);
  });

  it('a union branch added with its own required members is a widening, and an existing branch gaining a required member still demands the bump', () => {
    const json = (schema: z.ZodType): unknown => z.toJSONSchema(schema, { io: 'input' });
    const skip = z.strictObject({ skipped: z.string(), guess: z.string().exactOptional() });
    const vote = z.strictObject({
      guess: z.string(),
      total: z.int(),
      named: z.string().nullable(),
    });
    const before = z.strictObject({ o: skip.nullable() });
    const added = z.strictObject({ o: z.union([skip, vote]).nullable() });
    expect(narrowings(json(before), json(added), 'T')).toEqual([]);
    const grown = z.strictObject({
      o: z.union([skip.extend({ guess: z.string() }), vote]).nullable(),
    });
    expect(narrowings(json(before), json(grown), 'T')).toEqual(['T.o.guess became required']);
  });

  it('a tightened bound, a changed pattern and a shrunk enum or const set are each a narrowing, the loosened ones are not', () => {
    const int = (bounds: Record<string, unknown>): unknown => ({ type: 'integer', ...bounds });
    const str = (bounds: Record<string, unknown>): unknown => ({ type: 'string', ...bounds });
    const arr = (bounds: Record<string, unknown>): unknown => ({
      type: 'array',
      items: { type: 'string' },
      ...bounds,
    });
    const rows: readonly (readonly [string, unknown, unknown, readonly string[]])[] = [
      [
        'minimum raised',
        int({ minimum: 0 }),
        int({ minimum: 1 }),
        ['T minimum raised from 0 to 1'],
      ],
      [
        'exclusiveMinimum raised',
        int({ exclusiveMinimum: 0 }),
        int({ exclusiveMinimum: 2 }),
        ['T exclusiveMinimum raised from 0 to 2'],
      ],
      [
        'maximum lowered',
        int({ maximum: 10 }),
        int({ maximum: 9 }),
        ['T maximum lowered from 10 to 9'],
      ],
      [
        'exclusiveMaximum lowered',
        int({ exclusiveMaximum: 10 }),
        int({ exclusiveMaximum: 5 }),
        ['T exclusiveMaximum lowered from 10 to 5'],
      ],
      [
        'maxItems lowered',
        arr({ maxItems: 5 }),
        arr({ maxItems: 4 }),
        ['T maxItems lowered from 5 to 4'],
      ],
      [
        'minItems raised',
        arr({ minItems: 0 }),
        arr({ minItems: 1 }),
        ['T minItems raised from 0 to 1'],
      ],
      [
        'maxLength lowered',
        str({ maxLength: 8 }),
        str({ maxLength: 7 }),
        ['T maxLength lowered from 8 to 7'],
      ],
      [
        'minLength raised',
        str({ minLength: 1 }),
        str({ minLength: 2 }),
        ['T minLength raised from 1 to 2'],
      ],
      ['a bound added', int({}), int({ maximum: 3 }), ['T maximum lowered from none to 3']],
      [
        'pattern changed',
        str({ pattern: '^a' }),
        str({ pattern: '^b' }),
        ['T pattern changed from "^a" to "^b"'],
      ],
      ['pattern added', str({}), str({ pattern: '^a' }), ['T pattern changed from none to "^a"']],
      [
        'enum shrunk',
        str({ enum: ['x', 'y'] }),
        str({ enum: ['x'] }),
        ['T no longer accepts const:string:"y"'],
      ],
      ['const changed', { const: 1 }, { const: 2 }, ['T no longer accepts const:integer:1']],
      [
        'a nullable branch lowered',
        { anyOf: [int({ maximum: 10 }), { type: 'null' }] },
        { anyOf: [int({ maximum: 9 }), { type: 'null' }] },
        ['T maximum lowered from 10 to 9'],
      ],
      ['minimum lowered', int({ minimum: 1 }), int({ minimum: 0 }), []],
      [
        'maximum raised and a bound dropped',
        int({ maximum: 9, minimum: 0 }),
        int({ maximum: 10 }),
        [],
      ],
      ['pattern dropped', str({ pattern: '^a' }), str({}), []],
      ['enum grown', str({ enum: ['x'] }), str({ enum: ['x', 'y'] }), []],
    ];
    for (const [name, old, now, want] of rows) {
      expect(narrowings(old, now, 'T'), name).toEqual(want);
    }

    // The review's M7: spend.searches max 14 -> 9 on the real PriceRun with an unchanged version.
    const current = currentVersionFile();
    const run = record(structuredClone(current.priceRun), 'PriceRun schema');
    const spend = record(record(run['properties'], 'properties')['spend'], 'spend');
    record(record(spend['properties'], 'spend properties')['searches'], 'searches')['maximum'] = 9;
    expect(versionProblems(current, { ...current, priceRun: run })).toEqual([
      `PriceRun: PriceRun.spend.searches maximum lowered from 14 to 9 with PRICE_RUN_VERSION still ${String(current.version)}: bump it`,
    ]);
  });

  it('a listed pattern widening is no narrowing: every old match of the committed fixtures and of strings drawn from the old class matches the new pattern, and the reverse or an unlisted change still narrows', () => {
    // The CurrencyId row is the live schema's pattern, so the list cannot drift from ids.ts.
    expect(WIDENED_PATTERNS.map((w) => w.now)).toContain(jsonSchemaOf(CurrencyIdSchema)['pattern']);
    const strings = fixtureStrings();
    for (const { old, now } of WIDENED_PATTERNS) {
      const before = new RegExp(old, 'u');
      const after = new RegExp(now, 'v');
      const matched = strings.filter((s) => before.test(s));
      expect(matched, old).toEqual(expect.arrayContaining(['chaos', 'divine']));
      expect(
        matched.filter((s) => !after.test(s) || !CurrencyIdSchema.safeParse(s).success),
      ).toEqual([]);
      fc.assert(
        fc.property(
          fc.stringMatching(before),
          (s) => after.test(s) && CurrencyIdSchema.safeParse(s).success,
        ),
        { numRuns: 300, seed: 20261031 },
      );
      const str = (pattern: string): unknown => ({ type: 'string', pattern });
      expect(narrowings(str(old), str(now), 'T')).toEqual([]);
      expect(narrowings(str(now), str(old), 'T')).toEqual([
        `T pattern changed from ${JSON.stringify(now)} to ${JSON.stringify(old)}`,
      ]);
      expect(narrowings(str(old), str(`${now}x`), 'T')).toHaveLength(1);
      expect(narrowings(str('^[a-z]{1,8}$'), str(now), 'T')).toHaveLength(1);
    }
  });
});

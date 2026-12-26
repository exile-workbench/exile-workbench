// @layer module. S19 R2, R3, R4, AC2, AC3, AC4, AC19: every refusal corpus copy equals its expected outcome, with S4's preflight on each non-exchange input.
// eslint-disable-next-line no-restricted-imports -- the test serves the generated data folder beside the bundle and lists the refusal corpus folder, which readFixture cannot (S19 R2)
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson } from '@exile-workbench/contracts';
import { preflight, type PricingInput, type RateTable } from '@exile-workbench/pricing';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ensureEe2CoreBundle } from '../build/ensure-bundle.ts';
import { traceInput, type BuildDeps, type BuildRequest } from './build-input.ts';
import { loadBuildDeps } from './create-game-data.ts';
import { sourceRows } from './refusals-source.ts';

const REFUSALS = 'packages/game-data/test/fixtures/poe2/refusals';
const FOLDER = fileURLToPath(new URL('../test/fixtures/poe2/refusals/', import.meta.url));

const FROM = { source: 'held', downloadedMs: 0, bodySha256: '0'.repeat(64) } as const;

const ExpectedSchema = z.record(
  z.string(),
  z.discriminatedUnion('outcome', [
    z.strictObject({
      outcome: z.literal('input'),
      mode: z.enum(['ladder', 'exact', 'exchange']),
      path: z.string(),
    }),
    z.strictObject({ outcome: z.literal('unique-candidates') }),
    z.strictObject({ outcome: z.literal('refused'), reason: z.string(), error: z.string() }),
  ]),
);
type Expected = z.infer<typeof ExpectedSchema>[string];

const readerOf =
  (bundleUrl: URL) =>
  (relPath: string): Uint8Array | null =>
    new Uint8Array(readFileSync(fileURLToPath(new URL(relPath, bundleUrl))));

const requestOf = (itemText: string): BuildRequest => ({
  itemText,
  unidUnique: null,
  league: LeagueIdSchema.parse('Standard'),
  trade: { collapse: 'api', currency: null, listed: null },
});

/** What one copy answered: its outcome in expected.json's shape, its hash, and preflight's refusal of a non-exchange input. */
type Answer = {
  readonly actual: Expected;
  readonly rung0Hash: string | null;
  readonly preflightRefusal: unknown;
};

describe('refusal coverage', () => {
  let deps: BuildDeps | null = null;
  const calls = { preflight: 0, fetch: 0 };
  const rates: RateTable = { rateOf: () => 1, from: FROM };

  const countedPreflight = (input: PricingInput) => {
    calls.preflight += 1;
    return preflight(input, { rates, storeWritable: true });
  };

  const answerOf = (file: string): Answer => {
    if (deps === null) {
      throw new Error('no build deps');
    }
    const { outcome, path } = traceInput(deps, requestOf(readFixture(`${REFUSALS}/${file}`)));
    if (!outcome.ok) {
      const { reason, error } = outcome.error;
      return {
        actual: { outcome: 'refused', reason, error },
        rung0Hash: null,
        preflightRefusal: null,
      };
    }
    if (outcome.value.kind === 'unique-candidates') {
      return { actual: { outcome: 'unique-candidates' }, rung0Hash: null, preflightRefusal: null };
    }
    const { input, rung0Hash } = outcome.value;
    const checked = input.mode === 'exchange' ? null : countedPreflight(input);
    return {
      actual: { outcome: 'input', mode: input.mode, path: path ?? 'null' },
      rung0Hash,
      preflightRefusal: checked === null || checked.ok ? null : checked.error,
    };
  };

  const texts = (): string[] => readdirSync(FOLDER).filter((n) => n.endsWith('.txt'));

  const expected = (): Record<string, Expected> => {
    const read = parseJson(
      readFixture(`${REFUSALS}/expected.json`),
      ExpectedSchema,
      'refusals expected.json',
    );
    if (!read.ok) {
      throw new Error(`expected.json: ${JSON.stringify(read.error)}`);
    }
    return read.value;
  };

  /** The corpus files of the 52 old door rows; a row --add wrote is `price_checks` and carries its own expected.json member. */
  const oldFiles = (): Set<string> =>
    new Set(
      sourceRows(readFixture(`${REFUSALS}/SOURCE.md`))
        .filter((row) => row.source === 'old:agent_price_items')
        .map((row) => row.file),
    );

  const runOf = (rowIds: readonly number[]): Map<number, Answer> =>
    new Map(rowIds.map((id) => [id, answerOf(`${String(id)}.txt`)]));

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    deps = await loadBuildDeps({ readBytes: readerOf(bundleUrl), bundleUrl, log: () => undefined });
  }, 120_000);

  beforeEach(() => {
    calls.preflight = 0;
    calls.fetch = 0;
    vi.stubGlobal('fetch', () => {
      calls.fetch += 1;
      throw new Error('no network in the refusal coverage test');
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('every corpus txt file equals its expected outcome and the 52 old rows are all inputs', () => {
    const want = expected();
    const files = texts();
    expect(
      files.filter((f) => !(f in want)),
      'a corpus txt file with no expected.json member',
    ).toEqual([]);
    expect(
      Object.keys(want).filter((f) => !files.includes(f)),
      'an expected.json member with no corpus txt file',
    ).toEqual([]);
    const answers = new Map(files.map((f) => [f, answerOf(f)]));
    for (const [file, answer] of answers) {
      expect(answer.actual, file).toEqual(want[file]);
      expect(answer.preflightRefusal, `${file}: preflight refused its input`).toBeNull();
    }
    const old = oldFiles();
    const counted = [...answers].filter(([file]) => old.has(file)).map(([, a]) => a.actual);
    expect({
      rows: counted.length,
      input: counted.filter((a) => a.outcome === 'input').length,
      refused: counted.filter((a) => a.outcome === 'refused').length,
      uniqueCandidates: counted.filter((a) => a.outcome === 'unique-candidates').length,
      refusedErrors: [
        ...new Set(counted.flatMap((a) => (a.outcome === 'refused' ? [a.error] : []))),
      ],
    }).toEqual({
      rows: 52,
      input: 52,
      refused: 0,
      uniqueCandidates: 0,
      refusedErrors: [],
    });
  });

  it('rows 1444 to 1450 are ladder inputs, 112, 148 and 149 exchange inputs, and 1444 and 1446 share one rung0Hash', () => {
    const sceptres = [1444, 1445, 1446, 1447, 1448, 1449, 1450];
    const gems = [112, 148, 149];
    const run = runOf([...sceptres, ...gems]);
    for (const id of sceptres) {
      expect(run.get(id)?.actual, String(id)).toEqual({
        outcome: 'input',
        mode: 'ladder',
        path: 'ladder',
      });
    }
    for (const id of gems) {
      expect(run.get(id)?.actual, String(id)).toEqual({
        outcome: 'input',
        mode: 'exchange',
        path: 'exchange',
      });
    }
    const hash = run.get(1444)?.rung0Hash;
    expect(hash).toEqual(expect.any(String));
    expect(run.get(1446)?.rung0Hash).toBe(hash);
  });

  it('a unique tablet searches its name, its base and its uses remaining as a minimum: 1383 Wraeclast Besieged and 1392 Clear Skies', () => {
    const searchOf = (id: number, usesText: string) => {
      if (deps === null) {
        throw new Error('no build deps');
      }
      const text = readFixture(`${REFUSALS}/${String(id)}.txt`).replace('5 uses', usesText);
      const { outcome } = traceInput(deps, requestOf(text));
      const ask = outcome.ok && outcome.value.kind === 'input' ? outcome.value : null;
      const uses = ask?.input.stats.find((s) =>
        s.tradeIds.includes('pseudo.pseudo_number_of_uses_remaining'),
      );
      const { nameTrade, baseTypeTrade } = ask?.input.filters.searchExact ?? {};
      return [nameTrade, baseTypeTrade, uses?.roll?.min, ask?.warnings];
    };
    const full = ['compared with tablets of 5 or more uses left'];
    expect([searchOf(1383, '5 uses'), searchOf(1392, '5 uses')]).toEqual([
      ['Wraeclast Besieged', 'Breach Tablet', 5, full],
      ['Clear Skies', 'Delirium Tablet', 5, full],
    ]);
    expect(searchOf(1383, '1 use')).toEqual([
      'Wraeclast Besieged',
      'Breach Tablet',
      1,
      ['compared with tablets of 1 or more uses left'],
    ]);
  });

  it('the run over the corpus calls a stubbed global fetch 0 times', () => {
    const files = texts();
    const old = oldFiles();
    expect(files.filter((f) => old.has(f))).toHaveLength(52);
    files.forEach((f) => answerOf(f));
    expect(calls.preflight).toBeGreaterThan(0);
    expect(calls.fetch).toBe(0);
  });
});

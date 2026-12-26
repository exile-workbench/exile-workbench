// @layer unit. S8 Task 9 (R20, R25, R26, AC22, AC27-AC30): the 0-search price of an exchange record off the view.
import { readFixture } from '@exile-workbench/config/testing';
import { CurrencyIdSchema, LeagueIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { derivePriceTable } from './derive.ts';
import { overviewOf, parsed, passBodies, passView, type PassBody } from '../testing/ninja-pass.ts';
import { priceExchange } from './price-exchange.ts';
import type { ExchangePart, NinjaView } from './types.ts';
import { buildNinjaView } from './view.ts';

const FIXTURES = 'packages/pricing/src/ninja/fixtures/';
const PAGE = 'packages/contracts/fixtures/price/page-price-item-poe2.json';
const AGENT = 'packages/contracts/fixtures/agent/agent-price-item-poe2.json';
// sha256 of the Currency fixture's bytes (PROVENANCE.md).
const CURRENCY_SHA256 = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';
// The page fixture's pass: ratesFrom.overviewId and downloadedMs of its exchange cases.
const OVERVIEW_ID = 41;
const DOWNLOADED_MS = 1_791_756_000_000;

/** Every member an ExchangePart may carry, the ones AC27-AC29 compare. */
const PART_MEMBERS = [
  'status',
  'price',
  'divine',
  'rates',
  'ratesFrom',
  'basis',
  'warnings',
  'stack',
  'thin',
  'spend',
  'comparables',
] as const;

/** The members agent-price-item-poe2.json uncutGemText names that the part carries (AC30). */
const AGENT_MEMBERS = ['status', 'price', 'divine', 'basis', 'comparables', 'spend'] as const;

/** The recorded pass, plus `extra` bodies a case adds. */
const fixtureView = (extra: readonly PassBody[] = []): NinjaView =>
  passView('Forbidden Rites', { id: OVERVIEW_ID, firstDownloadMs: DOWNLOADED_MS }, [
    ...passBodies(),
    ...extra,
  ]);

const RecordsSchema = z.strictObject({
  comment: z.string(),
  records: z.array(
    z.strictObject({
      file: z.string(),
      refName: z.string(),
      tradeTag: CurrencyIdSchema.nullable(),
      stackSize: z.int().positive().nullable(),
    }),
  ),
});

const records = () =>
  parsed(readFixture(`${FIXTURES}exchange-records.json`), RecordsSchema, 'exchange-records')
    .records;

const recordOf = (file: string) => {
  const found = records().find((r) => r.file === file);
  if (found === undefined) {
    throw new Error(`${file} has no exchange record`);
  }
  return found;
};

const CaseSchema = z.object({ response: z.record(z.string(), z.json()) });

const responseOf = (fixture: string, name: string): Record<string, unknown> =>
  parsed(readFixture(fixture), z.object({ cases: z.record(z.string(), CaseSchema) }), fixture)
    .cases[name]?.response ?? {};

/** The response's values of the named members it carries, keyed as the part keys them. */
const membersOf = (
  response: Record<string, unknown>,
  names: readonly string[],
): Record<string, unknown> =>
  Object.fromEntries(names.filter((name) => name in response).map((n) => [n, response[n]]));

const priced = (file: string, view: NinjaView = fixtureView()): ExchangePart => {
  const { refName, tradeTag, stackSize } = recordOf(file);
  const result = priceExchange({ refName, tradeTag, stackSize }, view);
  if (!result.ok) {
    throw new Error(`${file} refused: ${result.error.reason}`);
  }
  return result.value;
};

/** The recorded answer said the same facts in the old door's words: its warnings are compared by their count. */
const sameFacts = (value: object): object =>
  'warnings' in value && Array.isArray(value.warnings)
    ? { ...value, warnings: value.warnings.length }
    : value;

describe('priceExchange', () => {
  it('a table without core adds no core-rate warning and the recorded exchange answers stay, its warnings in our words', () => {
    const plain = fixtureView();
    expect(plain.kind === 'ready' ? plain.table.core : 'missing').toBeUndefined();
    for (const { file } of records()) {
      expect(priced(file, plain).warnings.some((w) => w.startsWith('sudden rate jump'))).toBe(
        false,
      );
    }
    expect(sameFacts(membersOf(priced('exchange-essence.txt', plain), PART_MEMBERS))).toEqual(
      sameFacts(membersOf(responseOf(PAGE, 'thinExchange'), PART_MEMBERS)),
    );

    // The same pass over three earlier rows at a tenth of its chaos rate: the rate is guarded and warned.
    const rated = (chaos: number) => {
      const base = overviewOf('poe2-exchange-currency.json');
      return { ...base, core: { ...base.core, rates: { ...base.core?.rates, chaos } } };
    };
    const history = [1, 1, 1].map((chaos) =>
      derivePriceTable({
        bodies: [{ type: 'Currency', overview: rated(chaos) }],
        currencySha256: CURRENCY_SHA256,
        tradeTagToRefName: new Map(),
        history: [],
      }),
    );
    const guarded = buildNinjaView({
      league: LeagueIdSchema.parse('Forbidden Rites'),
      newestRow: {
        id: OVERVIEW_ID,
        firstDownloadMs: DOWNLOADED_MS,
        table: derivePriceTable({
          bodies: passBodies(),
          currencySha256: CURRENCY_SHA256,
          tradeTagToRefName: new Map(),
          history,
        }),
      },
      heldCurrency: null,
      enabled: true,
      storeReason: null,
      fill: { state: 'idle', waitMs: null },
      wallMs: DOWNLOADED_MS + 60_000,
    });
    expect(priced('exchange-essence.txt', guarded).warnings).toContain(
      `sudden rate jump: poe.ninja's chaos per divine is 10.67 times its highest in the last 6 updates, so that highest is used`,
    );
  });
});

describe('price exchange', () => {
  it('the 15 exchange-*.txt copies and uncut-skill-gem.txt, as the exchange records transcribed in exchange-records.json, each price at spend 0 and 0 on the fixture view', () => {
    const all = records();
    expect(all.map((r) => r.file)).toHaveLength(16);
    expect(all.filter((r) => r.file.startsWith('exchange-'))).toHaveLength(15);
    const view = fixtureView();
    for (const { file, refName, stackSize } of all) {
      // The transcription matches the copy: its name line and its Stack Size count.
      const lines = readFixture(`${FIXTURES}items/${file}`).split(/\r?\n/u);
      expect(lines[2], file).toBe(refName);
      const stack = lines.find((l) => l.startsWith('Stack Size: '));
      // "Stack Size: 7/20" holds 7.
      const count = stack?.slice('Stack Size: '.length).split('/')[0];
      expect(count === undefined ? null : Number(count), file).toBe(stackSize);

      const part = priced(file, view);
      expect(part.status, file).toBe('ok');
      expect(part.basis, file).toBe('exchange');
      expect(part.price?.amount, file).toBeGreaterThan(0);
      expect(part.spend, file).toStrictEqual({ searches: 0, fetches: 0 });
      expect(part.comparables, file).toBe(0);
    }
  });

  it('uncut-skill-gem.txt on the page fixture pass equals the uncutGemExchange response members', () => {
    const part = priced('uncut-skill-gem.txt');
    expect(sameFacts(part)).toStrictEqual(
      sameFacts(membersOf(responseOf(PAGE, 'uncutGemExchange'), PART_MEMBERS)),
    );
  });

  it('exchange-essence.txt equals the thinExchange response members with thin true', () => {
    const part = priced('exchange-essence.txt');
    expect(part.thin).toBe(true);
    expect(sameFacts(part)).toStrictEqual(
      sameFacts(membersOf(responseOf(PAGE, 'thinExchange'), PART_MEMBERS)),
    );
  });

  it('exchange-currency-alchemy.txt at stack 7 equals the currencyStack response members and a stack of 1 carries no stack line', () => {
    const part = priced('exchange-currency-alchemy.txt');
    expect(sameFacts(part)).toStrictEqual(
      sameFacts(membersOf(responseOf(PAGE, 'currencyStack'), PART_MEMBERS)),
    );

    const { refName, tradeTag } = recordOf('exchange-currency-alchemy.txt');
    const one = priceExchange({ refName, tradeTag, stackSize: 1 }, fixtureView());
    expect(one.ok && 'stack' in one.value).toBe(false);
    expect(one.ok && one.value.warnings).toStrictEqual([
      "price from poe.ninja's currency exchange, no trade search: Orb of Alchemy at 0.005168 divine",
    ]);
  });

  it('the agent door pass carries the status, price, divine, basis, comparables and spend that agent-price-item-poe2.json uncutGemText names', () => {
    const response = responseOf(AGENT, 'uncutGemText');
    expect(Object.keys(membersOf(response, AGENT_MEMBERS))).toEqual(AGENT_MEMBERS);
    const part = priced('uncut-skill-gem.txt');
    expect(membersOf(part, AGENT_MEMBERS)).toStrictEqual(membersOf(response, AGENT_MEMBERS));
  });

  it('a name in no line is no-market with the lookup warning, and a missing view refuses', () => {
    // The recorded pass has no Verisium and no Forgemarks overview: each read as a valid empty one (R7), every type is read.
    const view = fixtureView([
      { type: 'Verisium', overview: { lines: [] } },
      { type: 'Forgemarks', overview: { lines: [] } },
    ]);
    expect(priceExchange({ refName: 'Not A Line', tradeTag: null, stackSize: 3 }, view)).toEqual({
      ok: true,
      value: {
        status: 'no-market',
        price: null,
        divine: null,
        rates: { divine: 10.67, exalted: 10.67 / 761.1 },
        ratesFrom: view.kind === 'ready' ? view.from : null,
        basis: null,
        warnings: ['poe.ninja lists no Not A Line in its newest PoE2 prices'],
        spend: { searches: 0, fetches: 0 },
        comparables: 0,
      },
    });
    const missing = buildNinjaView({
      league: LeagueIdSchema.parse('Forbidden Rites'),
      newestRow: null,
      heldCurrency: null,
      enabled: true,
      storeReason: null,
      fill: { state: 'idle', waitMs: null },
      wallMs: DOWNLOADED_MS,
    });
    expect(
      priceExchange({ refName: 'Orb of Alchemy', tradeTag: null, stackSize: null }, missing),
    ).toMatchObject({ ok: false, error: { reason: 'no-rates', missing: ['divine', 'exalted'] } });
  });
});

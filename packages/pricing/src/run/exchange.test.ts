// @layer unit. S4 Task 23 (R0, R42, AC48, AC52): the exchange route copies S8's part and refuses its three
// reasons, with no command, over the exchange cases of S1's page-price-item-poe2.json.
import {
  CurrencyIdSchema,
  LeagueIdSchema,
  parsePriceAnswer,
  PriceRunSchema,
  toPriceAnswer,
  type PriceAnswer,
  type PriceRefusalReason,
  type Result,
} from '@exile-workbench/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ExchangePart, ExchangeRefusal, NinjaView } from '../ninja/types.ts';
import { inputOf } from '../testing/market.ts';
import { loadPagePrice } from '../testing/old-pricer/page-price.ts';
import type { PricingDeps, PricingInput } from '../types.ts';
import { priceExchangeRun } from './exchange.ts';
import { showPrice } from './show-price.ts';

const EXCHANGE_CASES = ['uncutGemExchange', 'thinExchange', 'currencyStack'] as const;
const RUN_ID = '0123456789abcdef0123456789abcdef';
const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');

const page = loadPagePrice();

const caseOf = (
  name: string,
): { readonly unit: 'exalted' | 'chaos'; readonly answer: PriceAnswer } => {
  const found = page.cases[name];
  if (found === undefined) {
    throw new Error(`no case ${name}`);
  }
  const parsed = parsePriceAnswer(found.response);
  const { unit } = found.request;
  if (!parsed.ok || (unit !== 'exalted' && unit !== 'chaos')) {
    throw new Error(`case ${name} is not a priced answer with a unit`);
  }
  return { unit, answer: parsed.value };
};

/** The part S8's step answers for a case: its own numbers, never recomputed here. */
const partOf = (answer: PriceAnswer): ExchangePart => ({
  status: answer.status === 'ok' ? 'ok' : 'no-market',
  price: answer.price,
  divine: answer.divine,
  rates: answer.rates,
  ratesFrom: answer.ratesFrom,
  basis: answer.basis === 'exchange' ? 'exchange' : null,
  warnings: [...answer.warnings],
  ...(answer.stack === undefined ? {} : { stack: answer.stack }),
  ...(answer.thin === undefined ? {} : { thin: answer.thin }),
  spend: { searches: 0, fetches: 0 },
  comparables: 0,
});

/** The view the fake step is handed: its content is S8's concern, only its identity is checked. */
const viewOf = (): NinjaView => ({
  kind: 'missing',
  league: LEAGUE,
  reason: 'disabled',
  fill: 'idle',
  fillWaitMs: null,
  storeReason: null,
});

const exchangeInput = (): PricingInput => ({
  ...inputOf([]),
  league: LEAGUE,
  mode: 'exchange',
  exchange: { refName: 'Orb of Alchemy', tradeTag: CurrencyIdSchema.parse('alch'), stackSize: 7 },
});

/** Full deps whose every trade door counts: the exchange route may call none of them. */
const depsOf = (answer: Result<ExchangePart, ExchangeRefusal>) => {
  const deps = {
    search: vi.fn<PricingDeps['search']>(),
    fetch: vi.fn<PricingDeps['fetch']>(),
    delay: vi.fn<PricingDeps['delay']>(),
    gateMs: vi.fn<PricingDeps['gateMs']>(),
    priceExchange: vi.fn<PricingDeps['priceExchange']>(() => answer),
    onPage: vi.fn<PricingDeps['onPage']>(),
    onStep: vi.fn<PricingDeps['onStep']>(),
    signal: new AbortController().signal,
  } satisfies PricingDeps;
  const commands = (): number =>
    deps.search.mock.calls.length +
    deps.fetch.mock.calls.length +
    deps.delay.mock.calls.length +
    deps.onPage.mock.calls.length +
    deps.onStep.mock.calls.length;
  return { deps, commands };
};

const ctxOf = () => ({ ninja: viewOf(), rng: vi.fn(() => RUN_ID) });

describe('exchange run', () => {
  it("a fake priceExchange answering uncutGemExchange, thinExchange and currencyStack yields 0 commands and an ok run with basis exchange, band null, comparables 0, thin and stack as answered, queryBody null, steps empty, countOracle skipped exchange and spend 0, and toPriceAnswer with showPrice equals each case's response", () => {
    for (const name of EXCHANGE_CASES) {
      const { unit, answer } = caseOf(name);
      const { deps, commands } = depsOf({ ok: true, value: partOf(answer) });
      const ctx = ctxOf();
      const input = exchangeInput();
      const result = priceExchangeRun(input, ctx, deps);
      if (!result.ok) {
        throw new Error(`${name} refused`);
      }
      const run = result.value;
      expect(commands(), name).toBe(0);
      expect(deps.priceExchange, name).toHaveBeenCalledExactlyOnceWith(input.exchange, ctx.ninja);
      expect(ctx.rng, name).toHaveBeenCalledOnce();
      expect(PriceRunSchema.parse(run), name).toEqual(run);
      expect(run, name).toMatchObject({
        runId: RUN_ID,
        status: 'ok',
        basis: 'exchange',
        band: null,
        floor: null,
        info: null,
        comparables: 0,
        queryBody: null,
        queryId: null,
        rung: null,
        strictAnchor: null,
        steps: [],
        rungs: [],
        listings: [],
        outliers: [],
        modVector: [],
        droppedMods: [],
        relaxedIdentity: [],
        unimposedMods: [],
        dropOrderPreview: [],
        countOracle: { skipped: 'exchange' },
        spend: { searches: 0, fetches: 0 },
      });
      expect(run.thin, name).toBe(answer.thin);
      expect(run.stack, name).toEqual(answer.stack);
      const shown = showPrice(run, unit);
      // S21 R5: the answer also carries the run's facts and steps, empty on an exchange run. S21 R6's `alt` is
      // left out: the recorded answers are older than it, show-price-alt.test.ts holds its rule.
      const projected = toPriceAnswer(run, { cached: false, ageMinutes: 0, shown });
      const s1 = Object.fromEntries(
        Object.entries(projected.shown).filter(([key]) => key !== 'alt'),
      );
      expect({ ...projected, shown: s1 }, name).toEqual({
        ...answer,
        facts: {
          droppedMods: [],
          loweredMins: false,
          soften: null,
          relaxedIdentity: [],
          medianAgeDays: null,
          freshCount: 0,
          stale: false,
          priceFixing: false,
          populationSwap: null,
        },
        steps: [],
      });
    }
    // The cases cover both optional members: currencyStack's shown.stack and thinExchange's thin.
    expect(caseOf('currencyStack').answer.shown.stack).toEqual({ size: 7, total: 28 });
    expect(caseOf('thinExchange').answer.thin).toBe(true);
  });

  it("the no-line part is no-market with basis null and its warning, and a fake priceExchange answering Err of S8's three reasons no-exchange-prices, no-rates and store-unavailable refuses with that same kind and 0 commands", () => {
    const priced = caseOf('uncutGemExchange').answer;
    const warning = 'poe.ninja lists no Orb of Alchemy in its newest PoE2 prices';
    const noLine: ExchangePart = {
      ...partOf(priced),
      status: 'no-market',
      price: null,
      divine: null,
      basis: null,
      warnings: [warning],
    };
    const lined = depsOf({ ok: true, value: noLine });
    const result = priceExchangeRun(exchangeInput(), ctxOf(), lined.deps);
    if (!result.ok) {
      throw new Error('the no-line part refused');
    }
    expect(lined.commands()).toBe(0);
    expect(PriceRunSchema.parse(result.value)).toEqual(result.value);
    expect(result.value).toMatchObject({
      status: 'no-market',
      basis: null,
      price: null,
      divine: null,
      warnings: [warning],
      spend: { searches: 0, fetches: 0 },
    });

    // The refusal table, row by row: S8's reason, the PricingRefusal kind.
    const rows: readonly (readonly [ExchangeRefusal, PriceRefusalReason])[] = [
      [
        {
          reason: 'no-exchange-prices',
          types: ['Currency'],
          downloading: true,
          text: 'text of no-exchange-prices',
        },
        'no-exchange-prices',
      ],
      [{ reason: 'no-rates', missing: ['divine'], text: 'text of no-rates' }, 'no-rates'],
      [{ reason: 'store-unavailable', text: 'text of store-unavailable' }, 'store-unavailable'],
    ];
    for (const [refusal, kind] of rows) {
      const { deps, commands } = depsOf({ ok: false, error: refusal });
      const ctx = ctxOf();
      expect(priceExchangeRun(exchangeInput(), ctx, deps), refusal.reason).toEqual({
        ok: false,
        error: {
          kind,
          error: refusal.text,
          retryAfterMs: null,
          spend: { searches: 0, fetches: 0 },
          steps: [],
        },
      });
      expect(commands(), refusal.reason).toBe(0);
      expect(ctx.rng, refusal.reason).not.toHaveBeenCalled();
    }
  });

  it('a PoE1 exchange input with a divine-only part runs as game poe1 with no exalted rate', () => {
    const part: ExchangePart = {
      ...partOf(caseOf('currencyStack').answer),
      rates: { divine: 200 },
    };
    const { deps } = depsOf({ ok: true, value: part });

    const result = priceExchangeRun({ ...exchangeInput(), game: 'poe1' }, ctxOf(), deps);

    expect(result.ok ? [result.value.game, result.value.rates] : result.error.error).toEqual([
      'poe1',
      { divine: 200 },
    ]);
    expect(result.ok && PriceRunSchema.safeParse(result.value).success).toBe(true);
  });

  it('an exchange-mode input with no exchange record is a broken invariant and throws', () => {
    const { deps } = depsOf({ ok: false, error: { reason: 'store-unavailable', text: 'x' } });
    expect(() => priceExchangeRun({ ...exchangeInput(), exchange: null }, ctxOf(), deps)).toThrow(
      'no exchange record',
    );
  });
});

// Test support (S4 R48): a whole run of one item over a scripted market, with what a client of the run saw of it.
import { PriceRunSchema, type PriceRun, type Trade2Listing } from '@exile-workbench/contracts';
import { runPricing } from '../run/driver.ts';
import type { Answer, Command, PricingInput, RunContext, StatFilter } from '../types.ts';
import type { Step } from '../walk/state.ts';
import { contextOf, inputOf, ratesOf } from './market.ts';
import { asksOf, currencyAsked, tradeOf } from './site-market.ts';

export const NOW_MS = 1_789_732_800_000;
export const ME = 'Me#1';
/** poe.ninja, 13.12.2026: 1 exalted is 0.27 chaos. */
export const EXALTED = 0.27;
export const RATES = { divine: 60, exalted: 0.27, alch: 0.02, regal: 0.3 } as const;

export const statOf = (n: number): StatFilter => ({
  tradeIds: [`explicit.stat_${String(n)}`],
  text: `stat ${String(n)}`,
  statRef: `stat ${String(n)}`,
  tag: 'explicit',
  roll: { min: 80, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [null],
  hidden: false,
  disabled: false,
});

/** 13.12.2026, one amulet search: the site puts every chaos listing before the first exalted one. */
export const amulets = (): readonly Trade2Listing[] => [
  ...asksOf('alch', 2, { amount: 1, currency: 'alch' }),
  ...asksOf('alchs', 1, { amount: 3, currency: 'alch' }),
  ...asksOf('regal', 1, { amount: 1, currency: 'regal' }),
  ...asksOf('c', 60, { amount: 1, currency: 'chaos' }),
  ...asksOf('e', 40, { amount: 1, currency: 'exalted' }),
  ...asksOf('d', 20, { amount: 1, currency: 'divine' }),
];

const ctxOf = (rates: Readonly<Record<string, number>>): RunContext =>
  contextOf({ rates: ratesOf(rates), ownAccounts: [ME], nowMs: NOW_MS });

export type Ran = {
  readonly ran: Awaited<ReturnType<typeof runPricing>>;
  readonly commands: readonly Command[];
  readonly pages: readonly (readonly Trade2Listing[])[];
  readonly calls: readonly { readonly searchN: number; readonly budget: number }[];
  /** Each tape row as `onStep` got it. */
  readonly rows: readonly Step[];
};

type Over = {
  readonly input?: PricingInput;
  readonly rates?: Readonly<Record<string, number>>;
  readonly signal?: AbortSignal;
  readonly maxSearches?: number;
  readonly priority?: 'background';
};

export const priced = async (
  respond: (command: Command) => Answer,
  over: Over = {},
): Promise<Ran> => {
  const trade = tradeOf(respond);
  const pages: (readonly Trade2Listing[])[] = [];
  const calls: { searchN: number; budget: number }[] = [];
  const rows: Step[] = [];
  const ran = await runPricing(
    over.input ?? inputOf([statOf(1)]),
    {
      ...ctxOf(over.rates ?? RATES),
      ...(over.maxSearches === undefined ? {} : { maxSearches: over.maxSearches }),
      ...(over.priority === undefined ? {} : { priority: over.priority }),
    },
    {
      search: trade.search,
      fetch: trade.fetch,
      delay: async () => Promise.resolve(),
      gateMs: () => 1000,
      priceExchange: () => {
        throw new Error('no exchange item here');
      },
      onPage: (listings) => {
        pages.push(listings);
      },
      onStep: (row) => {
        rows.push(row);
      },
      onCall: ({ searchN, budget }) => {
        calls.push({ searchN, budget });
      },
      signal: over.signal ?? new AbortController().signal,
    },
  );
  return { ran, commands: trade.commands, pages, calls, rows };
};

export const runOf = ({ ran }: Ran): PriceRun => {
  if (!ran.ok) {
    throw new Error(`the run refused: ${ran.error.error}`);
  }
  return PriceRunSchema.parse(ran.value);
};

/** The currency of every search sent, null for a search of every currency. */
export const askedOf = (commands: readonly Command[]): (string | null)[] =>
  commands.flatMap((command) => (command.kind === 'search' ? [currencyAsked(command.body)] : []));

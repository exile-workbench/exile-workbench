// Test support: the ninja module's peer over one poe.ninja pass, its view, rates and exchange step production's own.
import {
  NINJA_EXCHANGE_TYPES,
  NinjaPriceTableSchema,
  type NinjaExchangeType,
  type NinjaPriceTable,
} from '@exile-workbench/contracts';
import { buildNinjaView, priceExchange, rateTableOf } from '@exile-workbench/pricing';
import type { Peers } from '../../define-module.ts';

type Ninja = NonNullable<Peers['ninja']>;
type ViewInput = Parameters<typeof buildNinjaView>[0];

const unused = (): never => {
  throw new Error('not used');
};

type PassOver = {
  readonly names?: readonly string[];
  readonly types?: readonly NinjaExchangeType[];
  readonly thinNames?: readonly string[];
};

/** A price table with a line per name, a thin one per thin name, every type read unless `types` says less. */
const tableOf = ({
  names = [],
  types = NINJA_EXCHANGE_TYPES,
  thinNames = [],
}: PassOver): NinjaPriceTable => {
  const line = { type: 'LineageSupportGems', divines: 23, chaos: 1380, thin: false } as const;
  const lines: NinjaPriceTable['lines'] = {
    ...Object.fromEntries(names.map((name) => [name, line])),
    ...Object.fromEntries(thinNames.map((name) => [name, { ...line, thin: true }])),
  };
  return NinjaPriceTableSchema.parse({
    v: 2,
    divineChaos: 60,
    exaltedPerDivine: 120,
    exaltedChaos: 0.5,
    byTradeId: { chaos: 1, divine: 60, exalted: 0.5 },
    lines,
    readTypes: types,
    currencySha256: 'b'.repeat(64),
    uniques: {},
  });
};

const ninjaOver = (
  wallMs: number,
  pass: Partial<Pick<ViewInput, 'newestRow' | 'heldCurrency'>>,
): Ninja => ({
  view: (league) =>
    buildNinjaView({
      league,
      newestRow: null,
      heldCurrency: null,
      enabled: true,
      storeReason: null,
      fill: { state: 'idle', waitMs: null },
      wallMs,
      ...pass,
    }),
  rateTableOf,
  priceExchange,
  toAgentRates: unused,
  passAgeMs: () => null,
  uniquesAgeMs: () => null,
});

/** The newest stored pass, a minute old at every read. */
export const storedPass = (wallMs: number, over: PassOver): Ninja =>
  ninjaOver(wallMs, {
    newestRow: { id: 1, firstDownloadMs: wallMs - 60_000, table: tableOf(over) },
  });

/** The first pass under way: its Currency answer held, nothing stored. */
export const heldCurrency = (wallMs: number): Ninja =>
  ninjaOver(wallMs, {
    heldCurrency: { downloadedMs: wallMs - 60_000, table: tableOf({ types: ['Currency'] }) },
  });

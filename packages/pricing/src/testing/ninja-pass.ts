// Test support: the recorded PoE2 pass of poe.ninja (`ninja/fixtures/poe2-*`) and the view the real builders make of it.
import { readFixture } from '@exile-workbench/config/testing';
import {
  CurrencyIdSchema,
  LeagueIdSchema,
  NinjaExchangeOverviewSchema,
  NinjaExchangeTypeSchema,
  parseJson,
  type NinjaExchangeOverview,
  type NinjaExchangeType,
} from '@exile-workbench/contracts';
import { z } from 'zod';
import { derivePriceTable } from '../ninja/derive.ts';
import type { NinjaView } from '../ninja/types.ts';
import { buildNinjaView } from '../ninja/view.ts';

const FIXTURES = 'packages/pricing/src/ninja/fixtures/';
// sha256 of the Currency fixture's bytes (PROVENANCE.md).
const CURRENCY_SHA256 = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';

export type PassBody = {
  readonly type: NinjaExchangeType;
  readonly overview: NinjaExchangeOverview;
};

export const parsed = <T>(text: string, schema: z.ZodType<T>, name: string): T => {
  const result = parseJson(text, schema, name);
  if (!result.ok) {
    throw new Error(`${name} does not parse`);
  }
  return result.value;
};

export const overviewOf = (file: string): NinjaExchangeOverview =>
  parsed(readFixture(`${FIXTURES}${file}`), NinjaExchangeOverviewSchema, file);

/** The recorded pass: Currency, the two gem types and every kind. */
export const passBodies = (): readonly PassBody[] => {
  const kinds = parsed(
    readFixture(`${FIXTURES}poe2-exchange-kinds.json`),
    z.record(z.string(), NinjaExchangeOverviewSchema),
    'kinds',
  );
  return [
    { type: 'Currency', overview: overviewOf('poe2-exchange-currency.json') },
    { type: 'UncutGems', overview: overviewOf('poe2-exchange-uncut-gems.json') },
    { type: 'LineageSupportGems', overview: overviewOf('poe2-exchange-lineage-support-gems.json') },
    ...Object.entries(kinds).map(([type, overview]) => ({
      type: NinjaExchangeTypeSchema.parse(type),
      overview,
    })),
  ];
};

/** The view of `bodies` a minute after their download; a null row = no pass was stored. */
export const passView = (
  league: string,
  row: { readonly id: number; readonly firstDownloadMs: number } | null,
  bodies: readonly PassBody[] = passBodies(),
): NinjaView => {
  // The trade ids are the Currency overview's own item ids.
  const tradeTagToRefName = new Map(
    (bodies[0]?.overview.items ?? []).map((item) => [CurrencyIdSchema.parse(item.id), item.name]),
  );
  const table = derivePriceTable({
    ...{ bodies, tradeTagToRefName, history: [] },
    currencySha256: CURRENCY_SHA256,
  });
  return buildNinjaView({
    league: LeagueIdSchema.parse(league),
    newestRow: row === null ? null : { ...row, table },
    heldCurrency: null,
    enabled: true,
    storeReason: null,
    fill: { state: 'idle', waitMs: null },
    wallMs: (row?.firstDownloadMs ?? 0) + 60_000,
  });
};

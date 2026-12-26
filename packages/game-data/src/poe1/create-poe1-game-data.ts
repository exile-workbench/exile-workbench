// The PoE1 GameData (S23 R8, X84): over the APT core loaded once, its items table, PoB1's tier tables and APT's pseudo
// rules: createPoe1GameData (Factory). Every read happens here, once; the tier tables on their first ask.
import { CurrencyIdSchema, type CurrencyId } from '@exile-workbench/contracts';
import { z } from 'zod';
import { createAptCoreLoader } from '../apt/core.ts';
import type { GameData } from '../create-game-data.ts';
import { itemNamesOf } from '../item-names.ts';
import { pseudoTablesOf } from '../pseudo/pseudo-tables.ts';
import { buildPoe1Input, poe1PresetRows } from './build-input.ts';
import { buildPoe1ListingInput } from './build-listing-input.ts';
import { tradeTagToRefNameOf } from './exchange.ts';
import { createModTable } from './mod-affixes.ts';
import { createPoe1RequestBuilder } from './request-builder.ts';
import { createPoe1TierTable } from './tier-table.ts';
import { poe1UniqueRecords } from './unique-candidates.ts';

type Deps = {
  readonly read: (relPath: string) => string | null;
  readonly readBytes: (relPath: string) => Uint8Array | null;
  readonly bundleUrl: URL;
  readonly log: (line: string) => void;
};

const UNIQUE_MEMBER = '"unique":';
const TRADE_TAG_MEMBER = '"tradeTag"';
const NAME_MEMBER = '"name"';

const UniqueInfoSchema = z.looseObject({ refName: z.string(), namespace: z.literal('UNIQUE') });

/** Each UNIQUE record whole, by refName, the first in table order (a resolved copy takes it as its info). */
const uniqueInfoOf = (records: readonly unknown[]): ReadonlyMap<string, unknown> => {
  const infos = new Map<string, unknown>();
  for (const record of records) {
    const info = UniqueInfoSchema.safeParse(record);
    if (info.success && !infos.has(info.data.refName)) {
      infos.set(info.data.refName, record);
    }
  }
  return infos;
};

const currencyKeyed = (map: ReadonlyMap<string, string>): ReadonlyMap<CurrencyId, string> =>
  new Map(
    [...map].flatMap(([tag, refName]) => {
      const id = CurrencyIdSchema.safeParse(tag);
      return id.success ? [[id.data, refName] as const] : [];
    }),
  );

/** X36's GameData for PoE1; a bundle that does not load or init rejects (the daemon answers R7's refusal). */
export const createPoe1GameData = async (deps: Deps): Promise<GameData> => {
  const core = await createAptCoreLoader({
    bundleUrl: deps.bundleUrl,
    readBytes: deps.readBytes,
  })();
  const uniqueRecords = core.itemsWith(UNIQUE_MEMBER);
  const build = {
    core,
    uniques: poe1UniqueRecords(uniqueRecords),
    uniqueInfo: uniqueInfoOf(uniqueRecords),
    modTable: createModTable(deps.read),
  };
  const tags = currencyKeyed(tradeTagToRefNameOf(core.itemsWith(TRADE_TAG_MEMBER)));
  const pseudo = pseudoTablesOf(core);
  if (!pseudo.ok) {
    deps.log(`poe1 game data: no pseudo tables: ${pseudo.error}`);
  }
  const pseudoTables = pseudo.ok ? pseudo.value : null;
  return {
    buildInput: (req) => buildPoe1Input(build, req),
    buildListingInput: (req) => buildPoe1ListingInput(build, req),
    presetRows: (req) => poe1PresetRows(build, req),
    tradeTagToRefName: () => tags,
    itemNames: () => itemNamesOf(core.itemsWith(NAME_MEMBER)),
    tierTable: () => null,
    pseudoTables: () => pseudoTables,
    poe1: {
      tierTable: createPoe1TierTable(deps.read, deps.log),
      request: createPoe1RequestBuilder(core),
    },
  };
};

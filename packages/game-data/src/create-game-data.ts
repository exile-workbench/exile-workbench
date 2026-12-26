// S6 X36: the one GameData of a process, over the EE2 core loader, EE2's items table and the tier table: createGameData, loadBuildDeps (Factory).
import { parseJson, parseJsonText, type CurrencyId, type Result } from '@exile-workbench/contracts';
import type {
  Poe1RequestBuilder,
  Poe1TierTable,
  Poe2TierTable,
  PseudoTables,
} from '@exile-workbench/pricing';
import { z } from 'zod';
import { buildInput, type BuildDeps, type BuildRequest, type Rung0Outcome } from './build-input.ts';
import { createEe2CoreLoader, type Ee2PseudoSource } from './ee2/core.ts';
import { itemNamesOf, type ItemName } from './item-names.ts';
import { buildListingInput, type ListingRequest } from './listing/build-listing-input.ts';
import { presetRows } from './preset-rows.ts';
import { pseudoTablesOf } from './pseudo/pseudo-tables.ts';
import type { ItemRefusal, ListingRefusal } from './rung0/refusals.ts';
import type { PresetRow } from './rung0/stat-selection.ts';
import { readTradeTagRecords, tradeTagToRefName } from './rung0/trade-tags.ts';
import { readUniqueRecords, uniqueKey } from './rung0/unique-candidates.ts';
import { createTierTable } from './tiers/tier-table.ts';

/** EE2's items table, under the bundle's data folder. */
const ITEMS = 'data/en/items.ndjson';
const UNIQUE_MEMBER = '"unique":';

export type GameData = {
  readonly buildInput: (req: BuildRequest) => Result<Rung0Outcome, ItemRefusal>;
  /** S12b R26: a trade2 fetch row's rung-0 input, its own listing id excluded. */
  readonly buildListingInput: (req: ListingRequest) => Result<Rung0Outcome, ListingRefusal>;
  readonly tradeTagToRefName: () => ReadonlyMap<CurrencyId, string>;
  /** S39 R10: every name a screen can show, for one name index per process. Optional in the type only, as `presetRows`. */
  readonly itemNames?: () => readonly ItemName[];
  readonly tierTable: () => Poe2TierTable | null;
  /** S13 R39: EE2's pseudo rules and stat lines for the run's pseudo reader, null when they did not narrow. */
  readonly pseudoTables: () => PseudoTables | null;
  /** The copy's active preset rows with a trade id, hidden ones included; the agent door's read, no search's. */
  readonly presetRows?: (req: BuildRequest) => Result<readonly PresetRow[], string>;
  /** S23 R3, R20 (D-S23X-27): a PoE1 GameData's tier tables and APT body builder, the run's `poe1TierTable` and `poe1Request`. */
  readonly poe1?: {
    readonly tierTable: () => Poe1TierTable | null;
    readonly request: Poe1RequestBuilder;
  };
};

type Deps = {
  readonly read: (relPath: string) => string | null;
  readonly readBytes: (relPath: string) => Uint8Array | null;
  readonly bundleUrl: URL;
  readonly log: (line: string) => void;
};

const UniqueInfoSchema = z.looseObject({
  refName: z.string(),
  namespace: z.string(),
  unique: z.looseObject({ base: z.string() }),
});

/** Each UNIQUE record of the table whole, as EE2's ITEMS_ITERATOR answers it, by uniqueKey, the first in table order. */
const uniqueInfoOf = (itemsNdjson: string): ReadonlyMap<string, unknown> => {
  const infos = new Map<string, unknown>();
  for (const line of itemsNdjson.split('\n')) {
    if (!line.includes(UNIQUE_MEMBER)) {
      continue;
    }
    const parsed = parseJson(line, UniqueInfoSchema, 'UniqueInfo');
    if (!parsed.ok || parsed.value.namespace !== 'UNIQUE') {
      continue;
    }
    const key = uniqueKey({ refName: parsed.value.refName, base: parsed.value.unique.base });
    if (!infos.has(key)) {
      infos.set(key, parsed.value);
    }
  }
  return infos;
};

/** Every line of the table as data; a line that is no JSON is no record. */
const recordsOf = (itemsNdjson: string): readonly unknown[] =>
  itemsNdjson.split('\n').flatMap((line) => {
    const parsed = parseJsonText(line);
    return parsed.ok ? [parsed.value] : [];
  });

const valueOf = <T>(read: Result<T, string>): T => {
  if (!read.ok) {
    throw new Error(`game data: ${read.error}`);
  }
  return read.value;
};

/** The EE2 core, initialised once, and the items-table records buildInput reads; an unreadable items table throws (the daemon cannot price). */
export const loadBuildDeps = async (
  deps: Pick<Deps, 'readBytes' | 'bundleUrl' | 'log'>,
): Promise<
  BuildDeps & { readonly pseudo: Ee2PseudoSource; readonly itemNames: readonly ItemName[] }
> => {
  const core = await createEe2CoreLoader(deps)();
  const bytes = deps.readBytes(ITEMS);
  if (bytes === null) {
    throw new Error(`game data: ${ITEMS} is unreadable`);
  }
  const items = new TextDecoder().decode(bytes);
  return {
    core,
    tradeTags: valueOf(readTradeTagRecords(items, deps.log)),
    uniques: valueOf(readUniqueRecords(items, deps.log)),
    uniqueInfo: uniqueInfoOf(items),
    pseudo: core,
    itemNames: itemNamesOf(recordsOf(items)),
  };
};

/** The process's GameData (X36): every read happens here, once; the tier table on its first ask. */
export const createGameData = async (deps: Deps): Promise<GameData> => {
  const build = await loadBuildDeps(deps);
  const tags = tradeTagToRefName(build.tradeTags);
  const tierTable = createTierTable(deps.read, deps.log);
  const pseudo = pseudoTablesOf(build.pseudo);
  if (!pseudo.ok) {
    deps.log(`game data: no pseudo tables: ${pseudo.error}`);
  }
  const pseudoTables = pseudo.ok ? pseudo.value : null;
  return {
    buildInput: (req) => buildInput(build, req),
    buildListingInput: (req) => buildListingInput(build, req),
    presetRows: (req) => presetRows(build, req),
    tradeTagToRefName: () => tags,
    itemNames: () => build.itemNames,
    tierTable,
    pseudoTables: () => pseudoTables,
  };
};

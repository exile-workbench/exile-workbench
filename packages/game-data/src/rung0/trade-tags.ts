// The items table's trade-tagged records and the trade tag to refName map (S6 R19, S8 R20), as EE2's TRADE_TAG_TO_REF reads items.ndjson: readTradeTagRecords, tradeTagToRefName.
import {
  CurrencyIdSchema,
  parseJson,
  type CurrencyId,
  type Result,
} from '@exile-workbench/contracts';
import { z } from 'zod';
import { readTableLines } from './table-lines.ts';

// EE2 iterates the lines holding this text (`ITEMS_ITERATOR('"tradeTag":')`).
const TAGGED = '"tradeTag":';

const TradeTagRecordSchema = z.object({
  refName: z.string(),
  namespace: z.string(),
  tradeTag: CurrencyIdSchema,
});

/** An items-table record that trades on the bulk exchange by its tag. */
export type TradeTagRecord = {
  readonly refName: string;
  readonly namespace: string;
  readonly tradeTag: CurrencyId;
};

const TagKeySchema = z.looseObject({ tradeTag: z.string() });

const tagKeyOf = (line: string): string | null => {
  const parsed = parseJson(line, TagKeySchema, 'TradeTagKey');
  return parsed.ok ? parsed.value.tradeTag : null;
};

/**
 * Every record of EE2's `items.ndjson` with a `tradeTag`, in table order. Every tag of the pinned table is a
 * CurrencyId since S19 R11, so no tag is known bad: a tagged line that is no record refuses the table.
 */
export const readTradeTagRecords = (
  itemsNdjson: string,
  log: (line: string) => void,
): Result<readonly TradeTagRecord[], string> =>
  readTableLines(
    itemsNdjson,
    {
      member: TAGGED,
      schema: TradeTagRecordSchema,
      name: 'TradeTagRecord',
      kind: 'trade-tag',
      keyOf: tagKeyOf,
      known: [],
    },
    log,
  );

/** Each trade tag to its record's refName, a later record overwriting an earlier one as EE2's `Map.set` does. */
export const tradeTagToRefName = (
  records: readonly TradeTagRecord[],
): ReadonlyMap<CurrencyId, string> => new Map(records.map((r) => [r.tradeTag, r.refName]));

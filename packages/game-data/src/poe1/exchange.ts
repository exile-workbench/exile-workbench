// The PoE1 exchange record (S23 R13): the record routes (1) and (2) carry, and APT's trade tag -> refName map:
// exchangeRecordOf, tradeTagToRefNameOf.
import { z } from 'zod';

/** What an exchange input prices: the record's name, its trade tag (null for an exchangeable record), the stack. */
export type Poe1ExchangeRecord = {
  readonly refName: string;
  readonly tradeTag: string | null;
  readonly stackSize: number | null;
};

const STACK_SIZE = /^Stack Size: ([\d,.\s]+)\//m;

/** R13: `refName`, `tradeTag` or null, the digits before `/` of `Stack Size:` (thousands separators dropped) or null. */
export const exchangeRecordOf = (
  itemText: string,
  info: { readonly refName: string; readonly tradeTag?: string | undefined },
): Poe1ExchangeRecord => {
  const digits = STACK_SIZE.exec(itemText)?.[1]?.replace(/\D/g, '') ?? '';
  return {
    refName: info.refName,
    tradeTag: info.tradeTag ?? null,
    stackSize: digits === '' ? null : Number(digits),
  };
};

const TaggedRecordSchema = z.looseObject({ refName: z.string(), tradeTag: z.string() });

/** R13: every APT item record with a trade tag, keyed by the tag; a later record overwrites an earlier one. */
export const tradeTagToRefNameOf = (records: readonly unknown[]): ReadonlyMap<string, string> => {
  const map = new Map<string, string>();
  for (const record of records) {
    const tagged = TaggedRecordSchema.safeParse(record);
    if (tagged.success) {
      map.set(tagged.data.tradeTag, tagged.data.refName);
    }
  }
  return map;
};

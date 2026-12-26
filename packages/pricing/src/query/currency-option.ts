// R48: one search body narrowed to the listings priced in one currency (`trade_filters.price.option`), the member
// `item-filters.ts` writes for a caller who picked a currency.
import type { Trade2SearchBody } from '@exile-workbench/contracts';
import { isRecord } from '../oracle/body.ts';

type Members = Readonly<Record<string, unknown>>;

const membersOf = (value: unknown): Members => (isRecord(value) ? value : {});

const tradeFiltersOf = (body: Trade2SearchBody): Members =>
  membersOf(membersOf(body.query.filters)['trade_filters']);

/** Whether the body already asks for one currency: its page holds every ask the caller wants. */
export const namesCurrency = (body: Trade2SearchBody): boolean =>
  membersOf(membersOf(tradeFiltersOf(body)['filters'])['price'])['option'] !== undefined;

/** The same search over the listings priced in `currency` only, with its exact JSON text. */
export const inCurrency = (
  body: Trade2SearchBody,
  currency: string,
): { readonly body: Trade2SearchBody; readonly text: string } => {
  const trade = tradeFiltersOf(body);
  const narrowed: Trade2SearchBody = {
    ...body,
    query: {
      ...body.query,
      filters: {
        ...body.query.filters,
        trade_filters: {
          ...trade,
          filters: { ...membersOf(trade['filters']), price: { option: currency } },
        },
      },
    },
  };
  return { body: narrowed, text: JSON.stringify(narrowed) };
};

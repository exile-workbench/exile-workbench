// The search body of one rung (S4 R4, R5, R6): `Poe2TradeRequest.cs:106-310`, every member in the order it writes.
import type { Result, Trade2SearchBody } from '@exile-workbench/contracts';
import type { PricingInput, StatFilter } from '../types.ts';
import { itemFilters, type NotPorted } from './item-filters.ts';
import { miscFilters } from './misc-flags.ts';
import { statRows } from './stat-rows.ts';

/** group -> key -> member field -> value; `undefined` holds a dot-prop position the JSON leaves out. */
type FilterTree = Map<string, Map<string, Map<string, unknown>>>;

const setField = (
  tree: FilterTree,
  path: readonly [group: string, key: string, field: string],
  value: unknown,
): void => {
  const [group, key, field] = path;
  const keys = tree.get(group) ?? new Map<string, Map<string, unknown>>();
  tree.set(group, keys);
  const fields = keys.get(key) ?? new Map<string, unknown>();
  keys.set(key, fields);
  fields.set(field, value);
};

const objectOf = (fields: Map<string, unknown>): Record<string, unknown> =>
  Object.fromEntries([...fields].filter(([, value]) => value !== undefined));

const filtersOf = (tree: FilterTree): Record<string, unknown> =>
  Object.fromEntries(
    [...tree].map(([group, keys]) => [
      group,
      {
        filters: Object.fromEntries([...keys].map(([key, fields]) => [key, objectOf(fields)])),
      },
    ]),
  );

/**
 * One body: `status` securable, the `and` group then the other stat groups, the item filters, the misc flags and
 * the property rows in `query.filters`, `name` and `type`, then `sort.price` asc. `text` is its one canonical JSON,
 * the text `deps.search` sends and the run cache and the tape key on. An unknown category or an unported `item.` row
 * is `not-ported`.
 */
export const buildQuery = (
  input: PricingInput,
  activeStats: readonly StatFilter[],
): Result<{ body: Trade2SearchBody; text: string }, NotPorted> => {
  const item = itemFilters(input.filters, input.trade);
  if (!item.ok) {
    return item;
  }
  const rows = statRows(activeStats);
  if (!rows.ok) {
    return rows;
  }
  const tree: FilterTree = new Map();
  for (const [group, { filters }] of Object.entries(item.value.filters)) {
    for (const [key, member] of Object.entries(filters)) {
      for (const [field, value] of Object.entries(member)) {
        setField(tree, [group, key, field], value);
      }
    }
  }
  for (const [flag, { option }] of Object.entries(miscFilters(input.filters))) {
    setField(tree, ['misc_filters', flag, 'option'], option);
  }
  for (const { group, key, end, value } of rows.value.filterWrites) {
    setField(tree, [group, key, end], value ?? undefined);
  }
  const { name, type } = item.value;
  const body: Trade2SearchBody = {
    query: {
      status: { option: 'securable' },
      stats: [{ type: 'and', filters: rows.value.and }, ...rows.value.groups],
      filters: filtersOf(tree),
      ...(name === undefined ? {} : { name }),
      ...(type === undefined ? {} : { type }),
    },
    sort: { price: 'asc' },
  };
  return { ok: true, value: { body, text: JSON.stringify(body) } };
};

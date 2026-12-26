// @layer unit. S11 R4, AC5: an unmapped table or an unencodable column refuses the run, skipped and missing tables do not.
import { describe, expect, it } from 'vitest';
import { checkCatalog, type CatalogTable } from './catalog.ts';
import { TABLE_MAP } from './tables.ts';

const text = (name: string): CatalogTable['columns'][number] => ({ name, type: 'text', dims: 0 });
const int8 = (name: string): CatalogTable['columns'][number] => ({ name, type: 'int8', dims: 0 });

/** Every map table with its key and time columns as int8 or text. */
const wholeCatalog = (): CatalogTable[] =>
  TABLE_MAP.map((spec) => ({
    table: spec.table,
    partitionOf: null,
    columns: [
      ...spec.key.map((name) => (name === 'id' ? int8(name) : text(name))),
      ...(spec.time === null || spec.key.includes(spec.time) ? [] : [int8(spec.time)]),
      ...(spec.png === null ? [] : [{ name: spec.png, type: 'bytea', dims: 0 }]),
    ],
  }));

describe('catalog', () => {
  it('a table of no map row and a timestamptz column exit 2 naming them with nothing written, schemaversions and the listing_snapshots partitions are skipped, and a missing map table is absent with exit 0', () => {
    const extra = checkCatalog([
      ...wholeCatalog(),
      { table: 'new_table', partitionOf: null, columns: [int8('id')] },
    ]);
    expect(extra).toStrictEqual({ ok: false, reason: 'table new_table is in no map row' });

    const stamped = wholeCatalog().map((table) =>
      table.table === 'rates'
        ? {
            ...table,
            columns: [...table.columns, { name: 'fetched_at', type: 'timestamptz', dims: 0 }],
          }
        : table,
    );
    const typed = checkCatalog(stamped);
    expect(typed.ok).toBe(false);
    expect(typed.ok ? '' : typed.reason).toContain('rates.fetched_at');
    expect(typed.ok ? '' : typed.reason).toContain('timestamptz');

    const stray = wholeCatalog().map((table) =>
      table.table === 'meta'
        ? { ...table, columns: [...table.columns, { name: 'blob', type: 'bytea', dims: 0 }] }
        : table,
    );
    expect(checkCatalog(stray).ok).toBe(false);

    const withSkipped = [
      ...wholeCatalog().filter((table) => table.table !== 'build_items'),
      {
        table: 'schemaversions',
        partitionOf: null,
        columns: [{ name: 'scriptname', type: 'varchar', dims: 0 }],
      },
      {
        table: 'listing_snapshots_default',
        partitionOf: 'listing_snapshots',
        columns: [int8('id')],
      },
      { table: 'mod_liquidity_default', partitionOf: 'mod_liquidity', columns: [text('league')] },
      ...(['_text', '_int8', 'jsonb', 'numeric', 'bool', 'float8'] as const).map((type, i) => ({
        table: `unused_${String(i)}`,
        partitionOf: 'liquidity_samples',
        columns: [{ name: 'x', type, dims: type.startsWith('_') ? 1 : 0 }],
      })),
    ];
    const checked = checkCatalog(withSkipped);
    if (!checked.ok) {
      throw new Error(checked.reason);
    }
    expect(checked.plan.map((table) => table.table)).toStrictEqual(
      TABLE_MAP.map((spec) => spec.table),
    );
    expect(
      checked.plan.filter((table) => table.state === 'absent').map((table) => table.table),
    ).toStrictEqual(['build_items']);
    const vision = checked.plan.find((table) => table.table === 'vision_samples');
    expect(vision?.columns.map((column) => column.type)).toStrictEqual(['int8', 'int8', 'bytea']);
  });
});

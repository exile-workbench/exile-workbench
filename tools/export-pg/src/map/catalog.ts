// The catalog check (S11 R4): every non-partition table of `public` must be mapped or skipped and every column of a type R5 encodes, before anything is written.
import { SKIPPED_TABLES, TABLE_MAP, type TableSpec } from './tables.ts';

/** One catalog column: `pg_type.typname` (an array is `_<element>`) and its dimension count. */
export type CatalogColumn = { readonly name: string; readonly type: string; readonly dims: number };

/** One table of the snapshot's catalog. `partitionOf` names the parent of a partition (R4 reads it through the parent). */
export type CatalogTable = {
  readonly table: string;
  readonly partitionOf: string | null;
  readonly columns: readonly CatalogColumn[];
};

/** A map table with its catalog columns, or `absent` when the old database lacks it. */
export type PlannedTable = TableSpec & {
  readonly columns: readonly CatalogColumn[];
  readonly state: 'present' | 'absent';
};

export type CatalogCheck =
  | { readonly ok: true; readonly plan: readonly PlannedTable[] }
  | { readonly ok: false; readonly reason: string };

/** R5's types as `pg_type.typname`. `bytea` is judged apart: only in the map's `png` column. */
const SCALARS: readonly string[] = [
  'int8',
  'int4',
  'int2',
  'float8',
  'float4',
  'numeric',
  'text',
  'varchar',
  'bool',
  'json',
  'jsonb',
] as const;

const elementOf = (type: string): string => (type.startsWith('_') ? type.slice(1) : type);

const typeRefusal = (spec: TableSpec, column: CatalogColumn): string | null => {
  if (column.type === 'bytea') {
    return column.name === spec.png
      ? null
      : `${spec.table}.${column.name}: bytea outside the map's png column`;
  }
  const element = elementOf(column.type);
  const isArray = column.type.startsWith('_');
  if (!SCALARS.includes(element) || (isArray && column.dims > 1)) {
    return `${spec.table}.${column.name}: type ${column.type} (dims ${String(column.dims)}) is not one R5 encodes`;
  }
  return null;
};

type Planned = { readonly planned: PlannedTable | null; readonly refusal: string | null };

const planOf = (spec: TableSpec, table: CatalogTable | undefined): Planned => {
  if (table === undefined) {
    return { planned: { ...spec, columns: [], state: 'absent' }, refusal: null };
  }
  for (const column of table.columns) {
    const refusal = typeRefusal(spec, column);
    if (refusal !== null) {
      return { planned: null, refusal };
    }
  }
  const names = new Set(table.columns.map((column) => column.name));
  const missing = [...spec.key, ...(spec.time === null ? [] : [spec.time])].find(
    (name) => !names.has(name),
  );
  return missing === undefined
    ? { planned: { ...spec, columns: table.columns, state: 'present' }, refusal: null }
    : { planned: null, refusal: `${spec.table}: map column ${missing} is not in the catalog` };
};

/** R4: exit 2 material when a table is unmapped or a column untyped, the map's missing tables `absent`. */
export const checkCatalog = (catalog: readonly CatalogTable[]): CatalogCheck => {
  const mapped = new Set(TABLE_MAP.map((spec) => spec.table));
  const unmapped = catalog.find(
    (table) =>
      table.partitionOf === null &&
      !mapped.has(table.table) &&
      !SKIPPED_TABLES.includes(table.table),
  );
  if (unmapped !== undefined) {
    return { ok: false, reason: `table ${unmapped.table} is in no map row` };
  }
  const byName = new Map(
    catalog.filter((table) => table.partitionOf === null).map((table) => [table.table, table]),
  );
  const plan: PlannedTable[] = [];
  for (const spec of TABLE_MAP) {
    const { planned, refusal } = planOf(spec, byName.get(spec.table));
    if (planned === null) {
      return { ok: false, reason: refusal ?? spec.table };
    }
    plan.push(planned);
  }
  return { ok: true, plan };
};

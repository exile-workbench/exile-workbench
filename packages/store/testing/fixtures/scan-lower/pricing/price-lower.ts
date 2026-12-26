// Scan fixture (S9 R3): lower-case SQL words outside meta, each a failure, and two non-SQL controls that are no hit.
export const priceLower: readonly string[] = [
  'delete from "price_checks"',
  'insert or replace into "price_checks" ("id") values (1)',
  'update meta set "value" = 1',
  `delete
   from "price_checks"`,
  'replace into "price_checks" ("id") values (1)',
] as const;
export const notSql = (m: Map<string, number>): boolean => m.delete('update');

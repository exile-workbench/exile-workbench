// Scan fixture (S9 AC6): the meta folder's upsert words pass, its module owns an entry with a set.
export const metaUpsert = (oc: { doUpdateSet: (sql: string) => unknown }): unknown =>
  oc.doUpdateSet('ON CONFLICT ("key") DO UPDATE SET "value" = ?');

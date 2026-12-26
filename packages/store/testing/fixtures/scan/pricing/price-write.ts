// Scan fixture: an update and a delete outside meta, its module owns no entry.
export const priceWrite = (db: { updateTable: (table: string) => unknown }): readonly unknown[] => [
  db.updateTable('price_checks'),
  'DELETE FROM "price_checks"',
];

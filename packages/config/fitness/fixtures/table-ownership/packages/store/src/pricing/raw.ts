// Planted: the price folder's raw SQL names its own table and the scanner's.
export const SQL = 'SELECT "id" FROM "price_checks" JOIN "scan_runs" USING ("id")';

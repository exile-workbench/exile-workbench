// Scan fixture: SQL forms a phrase scan misses, each a failure, and controls that are no hit.
// Prose in a comment is no SQL: we delete from the cache, update the cache set and replace into nothing.
const TABLE = 'price_checks';
export const priceEvade: readonly string[] = [
  'update main.price_checks set "status" = 1',
  'update "main"."price_checks" set "status" = 1',
  'update price_checks as p set "status" = 1',
  'update price_checks indexed by i set "status" = 1',
  'delete /* a comment */ from "price_checks"',
  'update -- a comment\n "price_checks" set "status" = 1',
  'delete ' + 'from "price_checks"',
  'update "' + TABLE + '" set "status" = 1',
  `update ${TABLE} not indexed set "status" = 1`,
  'UpDaTe [price_checks] SeT "status" = 1',
  'insert or /* a comment */ replace into "price_checks" ("id") values (1)',
] as const;
export const allowed: readonly string[] = [
  'insert into "price_checks" ("id") values (1)',
  'select "status" from "price_checks" where "id" = 1',
  'could not read the cache, nothing to update',
] as const;
declare const ok: boolean;
declare const s: string;
declare const run: (sql: string) => void;
declare const call: (a: number, b: number) => string;
declare const db: Readonly<Record<string, ((table: string) => unknown) | undefined>>;
export const VERB = 'UPDATE';
export const evadeMore = (): readonly unknown[] => {
  run(`${VERB} price_checks SET status = 1`);
  const escaped = '\u0075pdate price_checks set status = 1';
  const ternary = 'update price_checks ' + (ok ? 'set a = 1' : 'set a = 2');
  const called = 'update ' + call(1, 2) + ' set status = 1';
  const viaKey = db['deleteFrom']?.('price_checks');
  const verb = 'DELETE';
  run(verb + ' FROM price_checks');
  // lift-verified 2026-12-09 curly fires without it
  // eslint-disable-next-line curly -- planted: a regex literal right after `)` must not hide the next literals
  if (ok) /`/.lastIndex = s.length;
  const hidden = `delete from price_checks`;
  const after = 'update price_checks set status = 1';
  return [escaped, ternary, called, viaKey, hidden, after];
};

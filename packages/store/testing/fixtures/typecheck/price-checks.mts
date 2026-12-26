// AC12 positive control (S5 R5): a query typed with the pricing module's own PriceDb compiles against price_checks.
import type { Compilable, Kysely } from 'kysely';
import type { PriceDb } from '../../../src/pricing/queries.ts';

export const latestCheck = (db: Kysely<PriceDb>): Compilable =>
  db.selectFrom('price_checks').select(['id', 'ts']).orderBy('ts', 'desc').limit(1);

// AC12 (S5 R5): a query typed with the pricing module's own PriceDb must not compile against the trade module's listing_snapshots.
import type { Kysely } from 'kysely';
import type { PriceDb } from '../../../src/pricing/queries.ts';

export const snapshots = (db: Kysely<PriceDb>): unknown => db.selectFrom('listing_snapshots');

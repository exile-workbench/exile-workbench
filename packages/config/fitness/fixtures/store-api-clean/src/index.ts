// Planted tree for TS-DATA-6: a store index that exposes only its own types.
import type { ListingRow } from './generated/db.generated.ts';

export type Listing = { readonly id: number };
const toListing = (row: ListingRow): Listing => ({ id: row.id });
export const listings = (): Listing[] => [toListing({ id: 1 })];
export type Reader = { read: (id: number) => Promise<Listing | undefined> };

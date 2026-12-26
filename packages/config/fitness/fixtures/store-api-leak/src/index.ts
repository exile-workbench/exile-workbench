// Planted tree for TS-DATA-6: a store index that leaks generated row types.
import type { Kysely } from 'kysely';
import type { ListingRow } from './generated/db.generated.ts';

export type { ListingRow } from './generated/db.generated.ts';
export type Reader = { read: (id: number) => Promise<ListingRow | undefined> };
export const readRows = (): ListingRow[] => [];
export type Fine = { id: number };
// A library alias over a row: only its alias type arguments name the row.
export type ReadonlyRow = Readonly<ListingRow>;
export type PartialRow = Partial<ListingRow>;

// A row reached only through a library member or signature (the TS lib and kysely are under node_modules).
type DB = { listing: ListingRow };
// eslint-disable-next-line @typescript-eslint/no-empty-object-type, @typescript-eslint/consistent-type-definitions -- planted leak shape: the row only through inherited library members
export interface S01ExtendsIterator extends Iterator<ListingRow> {}
export declare class S02ExtendsPromise extends Promise<ListingRow> {}
// Object.fromEntries<T> returns the anonymous `{ [k: string]: T }`.
export const s03FromEntries = Object.fromEntries<ListingRow>([]);
declare const rows: ListingRow[];
export const s05Push = rows.push;
export type S06Indexed = { f: Map<string, ListingRow>['get'] };
export type K01SelectFrom = Kysely<DB>['selectFrom'];
// eslint-disable-next-line @typescript-eslint/no-empty-object-type, @typescript-eslint/consistent-type-definitions -- planted leak shape: the row only through inherited library members
export interface K02Picks extends Pick<Kysely<DB>, 'selectFrom'> {}

// Repo shapes: a repo mapped alias and an index signature.
type Mine<T> = { [K in keyof T]: T[K] };
export type P01RepoMapped = Mine<ListingRow>;
export type P02IndexSig = { [k: string]: ListingRow };

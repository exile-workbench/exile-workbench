// Fixture: the store's writer importing Kysely, outside the query folders.
import type { Kysely } from 'kysely';

export type WriterDb = Kysely<Record<string, never>>;

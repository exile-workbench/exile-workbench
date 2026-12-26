// Fixture: a store query folder, where Kysely is allowed.
import type { Kysely } from 'kysely';

export type StatusDb = Kysely<Record<string, never>>;

// Fixture: contracts importing Kysely.
import type { Kysely } from 'kysely';

export type ContractsDb = Kysely<Record<string, never>>;

// Fixture: build output whose own import would break sql-only-in-store if it were followed.
import { Kysely } from 'kysely';

export const x = Kysely;

// The text of a caught value, for a log line or a refused Result: one copy for the overlay's main (S24 review W2).
// Exports messageOf, failureOf.
import type { Result } from '@exile-workbench/contracts';

export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const failureOf = <T>(error: unknown): Result<T, string> => ({
  ok: false,
  error: messageOf(error),
});

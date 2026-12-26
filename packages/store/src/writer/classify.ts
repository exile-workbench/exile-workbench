// Error classes in a batch (S5 R7): reject drops only the failing op, retry keeps the whole batch queued.

type ErrorClass = 'reject' | 'retry';

export type ClassifiedError = {
  readonly class: ErrorClass;
  readonly code: string;
  readonly message: string;
  /** False for a code outside the table: classed retry, the batch runner rejects it when an op threw it. */
  readonly known: boolean;
};

/** Code prefixes in match order. A prefix covers the extended codes (`SQLITE_CONSTRAINT_DATATYPE` is STRICT's type mismatch). */
const CLASS_BY_PREFIX: readonly (readonly [string, ErrorClass])[] = [
  ['SQLITE_CONSTRAINT', 'reject'],
  ['SQLITE_FULL', 'retry'],
  ['SQLITE_IOERR', 'retry'],
  ['SQLITE_BUSY', 'retry'],
  ['ENOSPC', 'retry'],
] as const;

const codeOf = (error: unknown): string =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : '';

export const classifyError = (error: unknown): ClassifiedError => {
  const code = codeOf(error);
  const message = error instanceof Error ? error.message : String(error);
  const hit = code === '' ? undefined : CLASS_BY_PREFIX.find(([prefix]) => code.startsWith(prefix));
  // An unknown error outside any op (BEGIN, COMMIT) keeps the batch: losing evidence is worse than a retry.
  return { class: hit?.[1] ?? 'retry', code, message, known: hit !== undefined };
};

// The violation ledger (S1 R26): each GGG answer that fails its schema is counted per schema and logged at most once per schema per hour of the monotonic clock, never with its body.
import type {
  ContractViolation,
  Family,
  GggSchemaName,
  Status,
  ViolationCount,
} from '@exile-workbench/contracts';
import type { Clock } from '../../adapters/clock.ts';

/** The log throttle per schema (S1 timer table). */
export const VIOLATION_LOG_EVERY_MS = 3_600_000;

/** The one log line of a violation: the schema, the first issue's path and the family. */
export type ViolationLogFields = {
  readonly schema: GggSchemaName;
  readonly path: string;
  readonly family: Family;
};

type ViolationLogger = {
  readonly warn: (fields: ViolationLogFields, message: string) => void;
};

export type ViolationLedgerDeps = {
  readonly clock: Pick<Clock, 'nowMs' | 'monoMs'>;
  readonly logger: ViolationLogger;
};

export type ViolationLedger = {
  readonly record: (schema: GggSchemaName, violation: ContractViolation, family: Family) => void;
  readonly read: () => Status['contracts']['violations'];
};

const firstPath = (violation: ContractViolation): string =>
  violation.issues[0]?.path.join('.') ?? '';

// The count stays a safe integer however long the daemon runs.
const nextCount = (previous: ViolationCount | undefined): number =>
  Math.min((previous?.count ?? 0) + 1, Number.MAX_SAFE_INTEGER);

export const createViolationLedger = (deps: ViolationLedgerDeps): ViolationLedger => {
  const counts = new Map<GggSchemaName, ViolationCount>();
  const loggedAtMono = new Map<GggSchemaName, number>();
  const logDue = (schema: GggSchemaName, mono: number): boolean => {
    const last = loggedAtMono.get(schema);
    return last === undefined || mono - last >= VIOLATION_LOG_EVERY_MS;
  };
  const record = (schema: GggSchemaName, violation: ContractViolation, family: Family): void => {
    const path = firstPath(violation);
    counts.set(schema, {
      count: nextCount(counts.get(schema)),
      lastAtMs: deps.clock.nowMs(),
      lastPath: path,
    });
    const mono = deps.clock.monoMs();
    if (logDue(schema, mono)) {
      loggedAtMono.set(schema, mono);
      deps.logger.warn({ schema, path, family }, 'contract violation');
    }
  };
  const read = (): Status['contracts']['violations'] => Object.fromEntries(counts);
  return { record, read };
};

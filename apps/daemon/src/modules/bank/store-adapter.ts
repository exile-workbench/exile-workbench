// The bank's store port over S5's meta (S2 R22, R24, X26): row kinds to meta keys, a read error kept as an error.
import type { Result } from '@exile-workbench/contracts';
import type { Meta, StoreReadError } from '@exile-workbench/store';
import type {
  BankStorePort,
  BankStoreReadError,
  RawRows,
  RowKey,
  TransportIdentity,
} from '@exile-workbench/trade';

const KEY_PREFIX = {
  snapshot: 'bank_snapshot:',
  history: 'bank_history:',
  incidents: 'bank_incidents:',
  rejected: 'bank_snapshot_rejected:',
} as const satisfies Readonly<Record<RowKey['kind'], string>>;

/** The meta key of one bank row (S5 owns the spelling, X26). */
const bankKey = (row: RowKey): string => `${KEY_PREFIX[row.kind]}${row.id}`;

/** S5's read error in the bank's terms: the bank never names the store. */
const toBankReadError = (error: StoreReadError): BankStoreReadError => ({
  code: error.code,
  detail: error.detail,
});

type ReadKind = Exclude<RowKey['kind'], 'rejected'>;
type ReadKey = { readonly kind: ReadKind; readonly id: string };

/** Every row the bank restores: per identity its snapshot and incidents, per account its history. */
const rowsToRead = (identities: readonly TransportIdentity[]): readonly ReadKey[] => {
  const reads: ReadKey[] = [];
  const accounts = new Set<string>();
  for (const identity of identities) {
    reads.push({ kind: 'snapshot', id: identity.id }, { kind: 'incidents', id: identity.id });
    if (identity.account !== null && !accounts.has(identity.account)) {
      accounts.add(identity.account);
      reads.push({ kind: 'history', id: identity.account });
    }
  }
  return reads;
};

/** A `meta.get` error ends the read as that error, never as an absent row (R24). */
export const createBankStoreAdapter = (
  meta: Pick<Meta, 'get' | 'put' | 'putDurable'>,
  identities: readonly TransportIdentity[],
): BankStorePort => ({
  readRows: (): Result<RawRows, BankStoreReadError> => {
    const found: Record<ReadKind, Record<string, string | null>> = {
      snapshot: {},
      history: {},
      incidents: {},
    };
    for (const row of rowsToRead(identities)) {
      const value = meta.get(bankKey(row));
      if (!value.ok) {
        return { ok: false, error: toBankReadError(value.error) };
      }
      found[row.kind][row.id] = value.value;
    }
    return {
      ok: true,
      value: { snapshots: found.snapshot, histories: found.history, incidents: found.incidents },
    };
  },
  // A rejection is S5's MetaWriteError carrying the StoreWriteError: the saver counts it as a failed attempt.
  putDurable: async (row, json) => meta.putDurable(bankKey(row), json),
  put: (row, json) => {
    meta.put(bankKey(row), json);
  },
});

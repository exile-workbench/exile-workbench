// The bank's view of the store (R22, R24): rows by kind and id, so the bank never names the meta keys.
import type { Result } from '@exile-workbench/contracts';
import type { RawRows, RowKey } from './types.ts';

/** A failed store read, as the adapter hands it to the bank (the bank never names the store). */
export type BankStoreReadError = { readonly code: string; readonly detail: string };

/**
 * The daemon adapter maps it onto S5's `meta` and S5's read error onto the bank's. A failed
 * `putDurable` rejects with an Error carrying `storeError: { code, detail }`.
 */
export type BankStorePort = {
  readonly readRows: () => Result<RawRows, BankStoreReadError>;
  readonly putDurable: (row: RowKey, json: string) => Promise<void>;
  readonly put: (row: RowKey, json: string) => void;
};

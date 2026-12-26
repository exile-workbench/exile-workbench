// Store error codes (S5 failure matrix) and the narrowed unions each store call can answer.

type StoreErrorCode =
  | 'store.locked'
  | 'store.data_dir'
  | 'store.open'
  | 'store.wrong_game'
  | 'store.migration_edited'
  | 'store.queue_full'
  | 'store.corrupt'
  | 'store.read'
  | 'store.read_busy'
  | 'store.read_timeout'
  | 'store.read_aborted'
  | 'store.write'
  | 'store.settings'
  | 'archive.unreadable'
  | 'archive.missing';

export type StoreError = {
  readonly code: StoreErrorCode;
  readonly detail: string;
};

type StoreErrorOf<C extends StoreErrorCode> = {
  readonly code: C;
  readonly detail: string;
};

export type StoreReadError = StoreErrorOf<'store.read'>;

/** What a heavy read (S9 R17-R23) can answer: StoreReadError stays narrow for the M1 reads. */
export type HeavyReadError = StoreErrorOf<
  'store.read' | 'store.read_busy' | 'store.read_timeout' | 'store.read_aborted'
>;

export type StoreWriteError = StoreErrorOf<'store.write' | 'store.queue_full' | 'store.corrupt'>;

export type SettingsError = StoreErrorOf<'store.settings' | 'store.write'>;

export type StoreOpenError = StoreErrorOf<
  | 'store.locked'
  | 'store.data_dir'
  | 'store.open'
  | 'store.wrong_game'
  | 'store.migration_edited'
  | 'store.corrupt'
  | 'store.settings'
>;

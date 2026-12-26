// ArchiveFs (S5 R8, R10, R21, R26): the one door between the archive and its bytes. Task 8's node adapter and the test MemoryArchive implement it.

/** The file's size and its last byte, `null` for an empty file. */
export type ArchiveStat = {
  readonly size: number;
  readonly lastByte: number | null;
};

/**
 * Paths are relative to `archive/poe2/`: a file is `<stream>/<YYYY-MM-DD>.jsonl`, a dir is `<stream>`.
 * A failure rejects with an Error whose `code` is Node's (`ENOENT`, `ENOSPC`, `EIO`).
 */
export type ArchiveFs = {
  /** Rejects `ENOENT` for a missing file. */
  readonly stat: (file: string) => Promise<ArchiveStat>;
  /** Appends at the end, creating the file. A failure may leave a prefix of `bytes` written. */
  readonly append: (file: string, bytes: Uint8Array) => Promise<void>;
  readonly fsync: (file: string) => Promise<void>;
  /** File names in `dir`, `[]` for a missing dir. */
  readonly list: (dir: string) => Promise<readonly string[]>;
  /** At most `length` bytes from `offset`, fewer at the end of the file. Rejects `ENOENT` for a missing file. */
  readonly readRange: (file: string, offset: number, length: number) => Promise<Uint8Array>;
  /** Free bytes on the `dataDir` volume (R21). */
  readonly freeBytes: () => Promise<number>;
  /** Releases the append handle of `file`, if any. */
  readonly close: (file: string) => Promise<void>;
};

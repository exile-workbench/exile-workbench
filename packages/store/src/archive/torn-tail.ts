// Torn-tail repair (S5 R10): a file whose last byte is not LF gets one LF, and the next line's offset comes from stat.
import type { StoreLogger } from '../deps.ts';
import type { ArchiveFs } from './port.ts';

const LF = 0x0a;

export type TailRepair = {
  /** The file's size after the repair: the next line's offset. */
  readonly size: number;
  /** True when one LF was appended. */
  readonly repaired: boolean;
};

const errorCode = (error: unknown): string =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : '';

/** Stats `file`, `{ size: 0, lastByte: null }` when it does not exist yet. */
const statOrEmpty = async (
  fs: ArchiveFs,
  file: string,
): Promise<{ readonly size: number; readonly lastByte: number | null }> => {
  try {
    return await fs.stat(file);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return { size: 0, lastByte: null };
    }
    throw error;
  }
};

/**
 * Closes a torn tail of `file` with one LF and answers the size to write at. Rejects when a stat or
 * the LF write fails: the caller treats the file as unknown and repairs again before its next write.
 */
export const repairTail = async (
  fs: ArchiveFs,
  logger: StoreLogger,
  file: string,
): Promise<TailRepair> => {
  const before = await statOrEmpty(fs, file);
  if (before.size === 0 || before.lastByte === LF) {
    return { size: before.size, repaired: false };
  }
  await fs.append(file, Uint8Array.of(LF));
  await fs.fsync(file);
  const after = await fs.stat(file);
  logger.warn({ file, offset: before.size }, 'archive torn tail closed with LF');
  return { size: after.size, repaired: true };
};

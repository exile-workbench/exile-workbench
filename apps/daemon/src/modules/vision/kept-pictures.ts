// The end of the kept pictures (S39 R24): the program prunes their folder only while it keeps, so the module drops those past 14 days at each start: dropOldPictures.
import { join } from 'node:path';
import type { FsAdapter } from '../../adapters/fs.ts';
import type { BaseContext } from '../../define-module.ts';

/** `MAX_AGE` of native/vision/src/keep.rs. */
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
/** The program's own names, `<utc>.png`, a half-written one too. Any other file is not ours. */
const NAME = /^(?<stamp>\d{8}T\d{9}Z)\.png(?:\.tmp)?$/u;

/** Whatever the switches say and with no program: the promise was made when the pictures were kept. A failure is logged, it never stops the module. */
export const dropOldPictures = async (
  { dataDir, clock, logger }: Pick<BaseContext, 'dataDir' | 'clock' | 'logger'>,
  { listNames, removeFile }: Pick<FsAdapter, 'listNames' | 'removeFile'>,
): Promise<void> => {
  const dir = join(dataDir, 'vision', 'unsure');
  // `20261213T063512123Z`: names in this form sort by time.
  const oldest = new Date(clock.nowMs() - MAX_AGE_MS).toISOString().replace(/[-:.]/gu, '');
  try {
    const names = await listNames(dir);
    const old = names.filter((name) => (NAME.exec(name)?.groups?.['stamp'] ?? oldest) < oldest);
    await Promise.all(old.map(async (name) => removeFile(join(dir, name))));
  } catch (error) {
    logger.warn({ err: error }, 'vision.pictures-not-removed');
  }
};

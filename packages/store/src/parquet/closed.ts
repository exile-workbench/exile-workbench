// The closed-day judge (S18 R8): which JSONL day files of a stream folder are closed, by S9 R10's rule, and which folders under archive/poe2 are streams.
import { dayOf } from '../archive/day-file.ts';

/** Day names and stream paths are ASCII: ordinal order, never the machine locale's. */
const ordinal = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Days older than max(the UTC day of `nowMs`, the newest day name in the folder), ascending: the open day is never closed. */
export const closedDays = (names: readonly string[], nowMs: number): readonly string[] => {
  const days = names.flatMap((name) => {
    const day = dayOf(name);
    return day === null ? [] : [day];
  });
  const sorted = days.toSorted(ordinal);
  const newest = sorted.at(-1) ?? '';
  const today = utcDay(nowMs);
  const open = newest > today ? newest : today;
  return sorted.filter((day) => day < open);
};

/** The stream folders (paths with `/`, relative to archive/poe2) of the archive's relative file paths: each folder directly holding a day file. */
export const streamFolders = (files: readonly string[]): readonly string[] => {
  const streams = new Set<string>();
  for (const file of files) {
    const parts = file.replaceAll('\\', '/').split('/');
    const name = parts.pop() ?? '';
    if (parts.length > 0 && dayOf(name) !== null) {
      streams.add(parts.join('/'));
    }
  }
  return [...streams].toSorted(ordinal);
};

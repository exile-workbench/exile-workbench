// The crash note (S48 R17, R21): what the fatal path writes to `<dataDir>\plugin-crash.json`, and what the next start makes of it: the plugins the stack ran through held off, or a safe start for a crash soon after a start with plugins that the stack cannot attribute.
import { join } from 'node:path';
import { parseJsonText } from '@exile-workbench/contracts';
import type { PluginsSettings } from '@exile-workbench/contracts/plugins';
import { z } from 'zod';
import type { FsAdapter } from '../adapters/fs.ts';
import { pluginsFolderOf } from './plugins.ts';

/** Outside `plugins\`, so discovery never reads it (R1). */
export const CRASH_NOTE_FILE = 'plugin-crash.json';
/** A crash within this uptime counts as one of the start (R17). */
const SOON_MS = 120_000;

export type CrashNote = {
  readonly atUtc: string;
  readonly uptimeMs: number;
  readonly loaded: readonly string[];
  readonly named: readonly string[];
};

const CrashNoteSchema = z.strictObject({
  atUtc: z.iso.datetime(),
  uptimeMs: z.int().min(0),
  loaded: z.array(z.string()).max(64),
  named: z.array(z.string()).max(64),
});

const decoded = (stack: string): string => {
  try {
    return decodeURIComponent(stack);
  } catch {
    return stack;
  }
};

// A frame names a file as a path or a file URL; both read as one lower-case path form here.
const namedIn = (stack: string, dataDir: string, loaded: readonly string[]): string[] => {
  const plain = decoded(stack).replaceAll('/', '\\').toLowerCase();
  const root = `${pluginsFolderOf(dataDir).toLowerCase()}\\`;
  return loaded.filter((name) => plain.includes(`${root}${name.toLowerCase()}\\`));
};

/** R17: none named for a value that is not an `Error` (its stack is the hook's, never the plugin's). */
export const crashNoteOf = (input: {
  readonly error: unknown;
  readonly dataDir: string;
  readonly atUtc: string;
  readonly uptimeMs: number;
  readonly loaded: readonly string[];
}): CrashNote => ({
  atUtc: input.atUtc,
  uptimeMs: input.uptimeMs,
  loaded: input.loaded,
  named:
    input.error instanceof Error
      ? namedIn(input.error.stack ?? '', input.dataDir, input.loaded)
      : [],
});

/** R17: a held-off plugin's row reason, this start and every later one until its Enable. */
export const crashReason = (atUtc: string): string => `crashed the daemon at ${atUtc}`;

/** The next start: the named plugins disabled with their row's reason and kept in `crashed`, or a safe start; `section` null = no change. */
export const afterCrash = (
  note: CrashNote,
  section: PluginsSettings,
): { readonly section: PluginsSettings | null; readonly off: ReadonlyMap<string, string> } => {
  if (note.named.length > 0) {
    const enabled = Object.fromEntries(
      Object.entries(section.enabled).filter(([name]) => !note.named.includes(name)),
    );
    const reason = crashReason(note.atUtc);
    const crashed = {
      ...section.crashed,
      ...Object.fromEntries(note.named.map((n) => [n, { atUtc: note.atUtc }])),
    };
    return {
      section: { ...section, enabled, crashed },
      off: new Map(note.named.map((n) => [n, reason])),
    };
  }
  const soon = note.loaded.length > 0 && note.uptimeMs < SOON_MS;
  return {
    section: soon ? { ...section, safeStart: { atUtc: note.atUtc } } : null,
    off: new Map(),
  };
};

/** R17: the fatal path's port; written before the close, bounded with it. */
export const writeCrashNote = async (
  dataDir: string,
  note: CrashNote,
  fs: Pick<FsAdapter, 'writeFlushed'>,
): Promise<void> =>
  fs.writeFlushed(join(dataDir, CRASH_NOTE_FILE), new TextEncoder().encode(JSON.stringify(note)));

/** R17: the note read once and deleted; an unreadable note is deleted and read as none. */
export const takeCrashNote = async (
  dataDir: string,
  fs: Pick<FsAdapter, 'kind' | 'readBytes' | 'removeFile'>,
): Promise<CrashNote | null> => {
  const path = join(dataDir, CRASH_NOTE_FILE);
  if ((await fs.kind(path)) !== 'file') {
    return null;
  }
  const text = parseJsonText(new TextDecoder().decode(await fs.readBytes(path)));
  await fs.removeFile(path);
  const note = text.ok ? CrashNoteSchema.safeParse(text.value) : null;
  return note?.success === true ? note.data : null;
};

// The retirement of S27's local modules (S48 R15, R16): the list file renamed `.retired` with its count logged, and a plugin's S27 data folder moved under plugin-data at its first enabled start.
import { join } from 'node:path';
import { parseJsonText, type Result } from '@exile-workbench/contracts';
import type { FsAdapter } from '../adapters/fs.ts';

const LIST_FILE = 'local-modules.json';
/** S27's folder of a local module's own files. */
const LOCAL_FOLDER = 'local';
const DATA_FOLDER = 'plugin-data';

type RetireDeps = {
  readonly dataDir: string;
  readonly fs: Pick<FsAdapter, 'kind' | 'readBytes' | 'replaceFile'>;
  readonly log: {
    readonly info: (fields: Readonly<Record<string, unknown>>, line: string) => void;
  };
};

// The count only: a listed path may name a private module, so no path is ever logged (R15).
const listedCount = (bytes: Uint8Array): number | null => {
  const parsed = parseJsonText(new TextDecoder().decode(bytes));
  const modules: unknown =
    parsed.ok && typeof parsed.value === 'object' && parsed.value !== null
      ? Reflect.get(parsed.value, 'modules')
      : null;
  return Array.isArray(modules) ? modules.length : null;
};

/** R15: the list renamed `local-modules.json.retired`; answers the count it listed, null when there was no list. */
export const retireLocalModulesList = async (deps: RetireDeps): Promise<number | null> => {
  const path = join(deps.dataDir, LIST_FILE);
  if ((await deps.fs.kind(path)) !== 'file') {
    return null;
  }
  const count = listedCount(await deps.fs.readBytes(path));
  await deps.fs.replaceFile(path, `${path}.retired`);
  deps.log.info({ count }, 'plugins.local-modules-retired');
  return count;
};

const codeOf = (error: unknown): string => {
  const code: unknown =
    typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
  return typeof code === 'string' ? code : 'unknown';
};

/**
 * R16: `local\<name>\` renamed to `plugin-data\<name>\` (one rename, same volume, so S27's DPAPI session stores carry
 * over) when only the old one exists; `kept` otherwise. A failed rename leaves both folders and names its code.
 */
export const moveLocalData = async (
  dataDir: string,
  name: string,
  fs: Pick<FsAdapter, 'kind' | 'makeDir' | 'replaceFile'>,
): Promise<Result<'moved' | 'kept', string>> => {
  const from = join(dataDir, LOCAL_FOLDER, name);
  const to = join(dataDir, DATA_FOLDER, name);
  if ((await fs.kind(to)) !== 'absent' || (await fs.kind(from)) !== 'dir') {
    return { ok: true, value: 'kept' };
  }
  return fs
    .makeDir(join(dataDir, DATA_FOLDER))
    .then(async () => fs.replaceFile(from, to))
    .then(
      () => ({ ok: true, value: 'moved' }) as const,
      (error: unknown) => ({ ok: false, error: codeOf(error) }) as const,
    );
};

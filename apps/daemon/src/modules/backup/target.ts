// The backup folder guard (S10 R23, S9 R43): the folder and the data folder compare as real paths through a port, rules in R23's order, as the Rust program's guard does.
import { win32 } from 'node:path';
import { INSTALL_MARKER } from '@exile-workbench/contracts/daemon-place';

type TargetRule =
  | 'not-absolute'
  | 'root'
  | 'under-install'
  | 'is-data-dir'
  | 'contains-data-dir'
  | 'under-archive'
  | 'under-vision';

export type TargetVerdict =
  { readonly ok: true; readonly dir: string } | { readonly ok: false; readonly rule: TargetRule };

/** `fs.realpathSync.native` (the module's index): the real path of an existing path, an `ENOENT` or `ENOTDIR` throw for an absent one. */
export type RealPath = (path: string) => string;

const SEP = '\\';

const isAbsent = (error: unknown): boolean =>
  error instanceof Error &&
  'code' in error &&
  (error.code === 'ENOENT' || error.code === 'ENOTDIR');

// As Rust's `Path::is_absolute` on Windows: a drive or share prefix and a root, so `\x` and `D:x` never resolve against the daemon's cwd.
const isAbsolute = (path: string): boolean =>
  win32.isAbsolute(path) && /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/])/iu.test(path);

const isRoot = (path: string): boolean => win32.parse(path).root === path;

const within = (base: string, key: string): boolean => key === base || key.startsWith(base + SEP);

/** The port's answer, `null` for an absent path. */
const tryReal = (path: string, realpath: RealPath): string | null => {
  try {
    return realpath(path);
  } catch (error) {
    if (isAbsent(error)) {
      return null;
    }
    throw error;
  }
};

/**
 * The real path of the resolved `path`, else of its nearest existing ancestor joined with the rest, else `path` as written (an
 * absent volume). `win32.resolve` leaves no trailing separator but a root's, and roots are refused before the compare.
 */
const realOf = (path: string, realpath: RealPath): string => {
  const rest: string[] = [];
  for (let probe = path; ; probe = win32.dirname(probe)) {
    const real = tryReal(probe, realpath);
    if (real !== null) {
      return win32.resolve(real, ...rest);
    }
    if (win32.dirname(probe) === probe) {
      return path;
    }
    rest.unshift(win32.basename(probe));
  }
};

/** A name as Windows compares it, as Rust's `fold`: trailing dots and spaces dropped. */
const foldSegment = (name: string): string => {
  let end = name.length;
  while (end > 0 && (name.charAt(end - 1) === '.' || name.charAt(end - 1) === ' ')) {
    end -= 1;
  }
  return name.slice(0, end);
};

/** The compare form: lower case (NTFS names compare case-insensitively), every segment folded. */
const keyOf = (path: string): string => path.toLowerCase().split(SEP).map(foldSegment).join(SEP);

/** The compare rules on path keys, first hit wins. */
const compareRule = (key: string, data: string): TargetRule | null => {
  const rules: readonly (readonly [TargetRule, boolean])[] = [
    ['is-data-dir', key === data],
    ['contains-data-dir', data.startsWith(key + SEP)],
    ['under-archive', within(win32.join(data, 'archive'), key)],
    ['under-vision', within(win32.join(data, 'vision'), key)],
  ];
  return rules.find(([, hit]) => hit)?.[0] ?? null;
};

const ruleOf = (
  dir: string,
  { dataDir, installDir = null, realpath }: Omit<TargetInput, 'dir'>,
): TargetRule | null => {
  if (!isAbsolute(dir)) {
    return 'not-absolute';
  }
  const written = win32.resolve(dir);
  // A root as written is refused before the port reads it, so `\\host\share\` touches no network.
  if (isRoot(written)) {
    return 'root';
  }
  const real = realOf(written, realpath);
  if (isRoot(real)) {
    return 'root';
  }
  // S38 R3a: Velopack deletes the install folder whole at an uninstall and at a reinstall, the copies with it.
  if (installDir !== null && within(keyOf(realOf(installDir, realpath)), keyOf(real))) {
    return 'under-install';
  }
  const data = realOf(win32.resolve(dataDir), realpath);
  return compareRule(keyOf(real), keyOf(data));
};

/** S38 R10: an installed daemon runs from `<install>\\current\\daemon`, the marker in `current`; null in a checkout. */
export const installDirOf = (binDir: string, exists: (path: string) => boolean): string | null => {
  const current = win32.dirname(binDir);
  return exists(win32.join(current, INSTALL_MARKER)) ? win32.dirname(current) : null;
};

type TargetInput = {
  readonly dir: string | undefined;
  readonly dataDir: string;
  /** The folder an uninstall deletes, null or absent in a checkout. */
  readonly installDir?: string | null;
  readonly realpath: RealPath;
};

/** R23: judges `dir` (absent = `<dataDir>\backups`) as the backup folder of `dataDir`. A port error other than an absent path throws. */
export const judgeTarget = (o: TargetInput): TargetVerdict => {
  const dir = o.dir ?? win32.join(o.dataDir, 'backups');
  const rule = ruleOf(dir, o);
  return rule === null ? { ok: true, dir } : { ok: false, rule };
};

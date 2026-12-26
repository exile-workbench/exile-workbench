// The daemon's command line (S7 inputs, R1, R3): --data-dir, --port, --log-level, and the start failure every start step reports.
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import {
  DEFAULT_DAEMON_PORT,
  GameSchema,
  type Game,
  type Result,
} from '@exile-workbench/contracts';
import type { FsAdapter } from '../adapters/fs.ts';

export type StartFailure =
  | 'bad-flag'
  | 'data-dir'
  | 'port-in-use'
  | 'bind'
  | 'token'
  | 'settings'
  | 'store-locked'
  | 'store-open'
  | 'module-start';

/** One start failure: the entry prints `daemon.<reason>: <detail>` on stderr and exits 1. */
export type StartError = { readonly reason: StartFailure; readonly detail: string };

/** The outcome of one start step. */
export type StartStep<T> = Result<T, StartError>;

type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error';

export type DaemonFlags = {
  readonly dataDir: string;
  readonly port: number | null;
  readonly logLevel: LogLevel;
  /** S48 R21: import no plugin this start. */
  readonly noPlugins: boolean;
};

export type FlagsInput = {
  readonly argv: readonly string[];
  /** `%LOCALAPPDATA%`, read by the entry: the default data folder's parent (X11). */
  readonly localAppData: string | undefined;
  /** The repo root when the daemon runs from inside it, else null: a data folder under it refuses. */
  readonly repoRoot: string | null;
  /** The fs adapter's path reads for the in-repo refusal. */
  readonly fs: Pick<FsAdapter, 'identity' | 'realPath'>;
};

const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error'] as const;
const DEFAULT_LOG_LEVEL = 'info';
const DATA_DIR_NAME = 'ExileWorkbench';
const PORT_PATTERN = /^(0|[1-9]\d{0,4})$/;
const MAX_PORT = 65535;

export const startError = <T>(reason: StartFailure, detail: string): StartStep<T> => ({
  ok: false,
  error: { reason, detail },
});

const badFlag = <T>(detail: string): StartStep<T> => startError('bad-flag', detail);

// A drive path (C:\x) or a UNC share (\\host\share). Drive-relative (C:x), root-relative (\x) and
// device paths (\\?\, \\.\) depend on the process state or skip normalisation, so they refuse.
const isFullPath = (path: string): boolean =>
  isAbsolute(path) &&
  (/^[a-zA-Z]:[\\/]/.test(path) || /^[\\/]{2}[^\\/?.]/.test(path)) &&
  !/^[\\/]{2}[?.][\\/]/.test(path);

// Inside or equal to the root. path.relative compares Windows paths case-insensitively and resolves
// `..` first, so `C:\Repo\x\..\y` and `c:\repo\y` both land inside.
const isInside = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

// By file identity: \\localhost\C$ spells another string but is the same folder. Every existing
// ancestor of the path is compared with the root, so a folder still to be created is judged by its parents.
const isInsideByIdentity = (
  root: string,
  path: string,
  identity: FsAdapter['identity'],
): boolean => {
  const rootId = identity(root);
  if (rootId === null) {
    return false;
  }
  for (let dir = path; ; dir = dirname(dir)) {
    if (identity(dir) === rootId) {
      return true;
    }
    if (dirname(dir) === dir) {
      return false;
    }
  }
};

// The string check, then on the real paths (an 8.3 short name, a junction or a subst drive resolved),
// then by identity (an administrative share): any of them inside refuses (R1).
const isInRepo = (root: string, dataDir: string, fs: FlagsInput['fs']): boolean => {
  if (isInside(root, dataDir)) {
    return true;
  }
  const realRoot = fs.realPath(root);
  const realDir = fs.realPath(dataDir);
  return isInside(realRoot, realDir) || isInsideByIdentity(realRoot, realDir, fs.identity);
};

const pickDataDir = (given: string | undefined, input: FlagsInput): StartStep<string> => {
  if (given === undefined) {
    const parent = input.localAppData;
    if (parent === undefined || !isFullPath(parent)) {
      return startError('data-dir', 'LOCALAPPDATA is not set to an absolute path: pass --data-dir');
    }
    return { ok: true, value: resolve(parent, DATA_DIR_NAME) };
  }
  if (!isFullPath(given)) {
    return badFlag(`--data-dir must be an absolute path, got "${given}"`);
  }
  const dataDir = resolve(given);
  const root = input.repoRoot;
  if (root !== null && isInRepo(root, dataDir, input.fs)) {
    return badFlag(`--data-dir must be outside the repo ${root}, got "${given}"`);
  }
  return { ok: true, value: dataDir };
};

const pickPort = (given: string | undefined): StartStep<number | null> => {
  if (given === undefined) {
    return { ok: true, value: null };
  }
  if (!PORT_PATTERN.test(given) || Number(given) > MAX_PORT) {
    return badFlag(`--port must be an integer 0..${String(MAX_PORT)}, got "${given}"`);
  }
  return { ok: true, value: Number(given) };
};

const pickLogLevel = (given: string | undefined): StartStep<LogLevel> => {
  if (given === undefined) {
    return { ok: true, value: DEFAULT_LOG_LEVEL };
  }
  const level = LOG_LEVELS.find((name) => name === given);
  if (level === undefined) {
    return badFlag(`--log-level must be one of ${LOG_LEVELS.join('|')}, got "${given}"`);
  }
  return { ok: true, value: level };
};

type RawFlags = {
  readonly dataDir: string | undefined;
  readonly port: string | undefined;
  readonly logLevel: string | undefined;
  readonly noPlugins: boolean;
};

const readRaw = (argv: readonly string[]): StartStep<RawFlags> => {
  try {
    const { values } = parseArgs({
      args: [...argv],
      strict: true,
      allowPositionals: false,
      options: {
        'data-dir': { type: 'string' },
        port: { type: 'string' },
        'log-level': { type: 'string' },
        'no-plugins': { type: 'boolean' },
      },
    });
    return {
      ok: true,
      value: {
        dataDir: values['data-dir'],
        port: values.port,
        logLevel: values['log-level'],
        noPlugins: values['no-plugins'] === true,
      },
    };
  } catch (error) {
    return badFlag(error instanceof Error ? error.message : 'unreadable command line');
  }
};

/** Parses the command line. Unknown flags, positionals and bad values refuse with `bad-flag`. */
export const parseFlags = (input: FlagsInput): StartStep<DaemonFlags> => {
  const raw = readRaw(input.argv);
  if (!raw.ok) {
    return raw;
  }
  const dataDir = pickDataDir(raw.value.dataDir, input);
  if (!dataDir.ok) {
    return dataDir;
  }
  const port = pickPort(raw.value.port);
  if (!port.ok) {
    return port;
  }
  const logLevel = pickLogLevel(raw.value.logLevel);
  if (!logLevel.ok) {
    return logLevel;
  }
  return {
    ok: true,
    value: {
      dataDir: dataDir.value,
      port: port.value,
      logLevel: logLevel.value,
      noPlugins: raw.value.noPlugins,
    },
  };
};

/** `daemon --rebuild verify|repair|liquidity|builds [--game poe1|poe2] [--data-dir <abs>] [--from YYYY-MM-DD]` (S9 R26, R28, S13 R16, S26 R8, S35 R12). */
export type RebuildFlags = {
  readonly dataDir: string;
  readonly mode: 'verify' | 'repair' | 'liquidity' | 'builds';
  /** The game whose store is rebuilt. Absent = `poe2`. */
  readonly game?: Game;
  /** `YYYY-MM-DD`, null = every day file. Always null for `liquidity` and `builds`, which take no `--from`. */
  readonly from: string | null;
};

const REBUILD_MODES = ['verify', 'repair', 'liquidity', 'builds'] as const;
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const FEBRUARY = 2;
const LONG_MONTHS = [1, 3, 5, 7, 8, 10, 12] as const;

const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

const daysIn = (year: number, month: number): number => {
  if (month === FEBRUARY) {
    return isLeapYear(year) ? 29 : 28;
  }
  return LONG_MONTHS.some((m) => m === month) ? 31 : 30;
};

// A calendar day: 2026-02-30 and 2026-13-01 refuse, as the day file names they would select do not exist.
const isCalendarDay = (day: string): boolean => {
  const match = DAY_PATTERN.exec(day);
  if (match === null) {
    return false;
  }
  const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return month >= 1 && month <= 12 && date >= 1 && date <= daysIn(year, month);
};

const pickMode = (given: string | undefined): StartStep<RebuildFlags['mode']> => {
  const mode = REBUILD_MODES.find((name) => name === given);
  if (mode === undefined) {
    return badFlag(`--rebuild must be one of ${REBUILD_MODES.join('|')}, got "${String(given)}"`);
  }
  return { ok: true, value: mode };
};

/** S26 R8, S30 R5: absent stays absent (`poe2`), and every mode takes either game. */
const pickGame = (given: string | undefined): StartStep<Pick<RebuildFlags, 'game'>> => {
  if (given === undefined) {
    return { ok: true, value: {} };
  }
  const game = GameSchema.safeParse(given);
  return game.success
    ? { ok: true, value: { game: game.data } }
    : badFlag(`--game must be one of poe1|poe2, got "${given}"`);
};

const pickFrom = (given: string | undefined): StartStep<string | null> => {
  if (given === undefined) {
    return { ok: true, value: null };
  }
  if (!isCalendarDay(given)) {
    return badFlag(`--from must be a day YYYY-MM-DD, got "${given}"`);
  }
  return { ok: true, value: given };
};

type RawRebuild = {
  readonly rebuild: string | undefined;
  readonly game: string | undefined;
  readonly dataDir: string | undefined;
  readonly from: string | undefined;
};

const readRawRebuild = (argv: readonly string[]): StartStep<RawRebuild> => {
  try {
    const { values } = parseArgs({
      args: [...argv],
      strict: true,
      allowPositionals: false,
      options: {
        rebuild: { type: 'string' },
        game: { type: 'string' },
        'data-dir': { type: 'string' },
        from: { type: 'string' },
      },
    });
    return {
      ok: true,
      value: {
        rebuild: values.rebuild,
        game: values.game,
        dataDir: values['data-dir'],
        from: values.from,
      },
    };
  } catch (error) {
    return badFlag(error instanceof Error ? error.message : 'unreadable command line');
  }
};

/**
 * Parses the rebuild command line with a normal start's data folder rules (pickDataDir). `--from`
 * without `--rebuild`, a mode or game not of the list, a day that is no calendar day and any
 * other flag refuse with `bad-flag`.
 */
export const parseRebuildFlags = (input: FlagsInput): StartStep<RebuildFlags> => {
  const raw = readRawRebuild(input.argv);
  if (!raw.ok) {
    return raw;
  }
  if (raw.value.rebuild === undefined) {
    return badFlag(
      raw.value.from === undefined ? '--rebuild is missing' : '--from needs --rebuild',
    );
  }
  const mode = pickMode(raw.value.rebuild);
  if (!mode.ok) {
    return mode;
  }
  const game = pickGame(raw.value.game);
  if (!game.ok) {
    return game;
  }
  // S13 R16, S35 R12: the liquidity and builds rebuilds read every line, so they take no day.
  if ((mode.value === 'liquidity' || mode.value === 'builds') && raw.value.from !== undefined) {
    return badFlag(`--from does not apply to --rebuild ${mode.value}`);
  }
  const from = pickFrom(raw.value.from);
  if (!from.ok) {
    return from;
  }
  const dataDir = pickDataDir(raw.value.dataDir, input);
  if (!dataDir.ok) {
    return dataDir;
  }
  return {
    ok: true,
    value: { dataDir: dataDir.value, mode: mode.value, ...game.value, from: from.value },
  };
};

/** `daemon --import-session <file> [--replace] [--data-dir <abs>]` (S27 R19). */
export type ImportSessionFlags = {
  readonly file: string;
  readonly replace: boolean;
  readonly dataDir: string;
};

const IMPORT_USAGE = 'expected --import-session <file> [--replace] [--data-dir <absolute path>]';

type RawImport = Omit<ImportSessionFlags, 'dataDir'> & { readonly dataDir: string | undefined };

// The caught message is dropped: it quotes the argument, which may be the cookie itself.
const readRawImport = (argv: readonly string[]): StartStep<RawImport> => {
  try {
    const { values } = parseArgs({
      args: [...argv],
      strict: true,
      allowPositionals: false,
      options: {
        'import-session': { type: 'string' },
        replace: { type: 'boolean' },
        'data-dir': { type: 'string' },
      },
    });
    const file = values['import-session'] ?? '';
    return file === ''
      ? badFlag(IMPORT_USAGE)
      : {
          ok: true,
          value: { file, replace: values.replace ?? false, dataDir: values['data-dir'] },
        };
  } catch {
    return badFlag(IMPORT_USAGE);
  }
};

/** Parses the import command line with a normal start's data folder rules (pickDataDir). */
export const parseImportSessionFlags = (input: FlagsInput): StartStep<ImportSessionFlags> => {
  const raw = readRawImport(input.argv);
  if (!raw.ok) {
    return raw;
  }
  const dataDir = pickDataDir(raw.value.dataDir, input);
  return dataDir.ok ? { ok: true, value: { ...raw.value, dataDir: dataDir.value } } : dataDir;
};

/** The port to bind: --port, else settings.daemon.port, else 17860 (R3). */
export const resolvePort = (sources: {
  readonly flag: number | null;
  readonly setting: number | undefined;
}): number => sources.flag ?? sources.setting ?? DEFAULT_DAEMON_PORT;

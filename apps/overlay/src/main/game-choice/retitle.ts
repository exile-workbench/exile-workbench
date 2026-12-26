// The same-game restart for a renamed game window (S24 R19b, 10.12.2026): the overlay host attaches to one exact title,
// read once at start, so when the running game's window shows another full title the overlay relaunches itself for the
// same game. The relaunch carries a record of each restart, so across relaunches a title restarts at most once and all
// titles together at most RETITLE_CAP times per RETITLE_WINDOW_MS; when unsure, no restart. Exports RETITLE_WINDOW_MS,
// RETITLE_CAP, retitleDecision, retitleRecords, keptArgs, recordArg, Attached, Retitle, RetitleRecord.

/** How long a restart record counts (and lives in the relaunch arguments). */
export const RETITLE_WINDOW_MS = 600_000;
/** Restarts of any title within RETITLE_WINDOW_MS; at the cap the window stays unattached until a record ages out. */
export const RETITLE_CAP = 2;
const RETITLE_FLAG = '--ew-retitled=';

/** The title the host attached to at start, and whether it is the user's own windowTitle setting (never restarted for). */
export type Attached = { readonly title: string; readonly own: boolean };

/** One restart this process's arguments carry: when and for which title. */
export type RetitleRecord = { readonly atMs: number; readonly title: string };

export type Retitle =
  | { readonly kind: 'none' }
  | { readonly kind: 'capped'; readonly title: string; readonly untilMs: number }
  | { readonly kind: 'defer'; readonly title: string; readonly from: string; readonly busy: string }
  | { readonly kind: 'restart'; readonly title: string; readonly from: string };

/**
 * Nothing until the host is configured, for the user's own setting, with no game window, for the title the host already
 * waits for, or for a title restarted for within the window; at the cap, capped until the oldest record ages out; else
 * restart, deferred while busy (as the game switch).
 */
export const retitleDecision = (at: {
  readonly attached: Attached | null;
  readonly seen: string | undefined;
  readonly records: readonly RetitleRecord[];
  readonly busy: string | null;
}): Retitle => {
  const { attached, seen, records } = at;
  if (attached === null || attached.own || seen === undefined || seen === attached.title) {
    return { kind: 'none' };
  }
  if (records.some((record) => record.title === seen)) {
    return { kind: 'none' };
  }
  if (records.length >= RETITLE_CAP) {
    const oldest = Math.min(...records.map((record) => record.atMs));
    return { kind: 'capped', title: seen, untilMs: oldest + RETITLE_WINDOW_MS };
  }
  return at.busy === null
    ? { kind: 'restart', title: seen, from: attached.title }
    : { kind: 'defer', title: seen, from: attached.title, busy: at.busy };
};

type Entry = RetitleRecord & { readonly arg: string };

const entriesOf = (args: readonly string[]): readonly Entry[] =>
  args.flatMap((arg) => {
    if (!arg.startsWith(RETITLE_FLAG)) {
      return [];
    }
    const value = arg.slice(RETITLE_FLAG.length);
    const cut = value.indexOf(':');
    const atMs = Number(value.slice(0, cut));
    if (cut < 1 || !Number.isFinite(atMs)) {
      return [];
    }
    return [{ atMs, title: Buffer.from(value.slice(cut + 1), 'base64url').toString('utf8'), arg }];
  });

// A record from the future (the clock jumped back) still counts: dropping it would let each title restart once more.
const isFresh = (entry: RetitleRecord, nowMs: number): boolean =>
  Math.abs(nowMs - entry.atMs) < RETITLE_WINDOW_MS;

/** The restarts this process's arguments record within the window, whatever their title. */
export const retitleRecords = (args: readonly string[], nowMs: number): readonly RetitleRecord[] =>
  entriesOf(args)
    .filter((entry) => isFresh(entry, nowMs))
    .map(({ atMs, title }) => ({ atMs, title }));

/** The arguments with every restart record past the window dropped (the fresh ones kept for the next relaunch). */
export const keptArgs = (args: readonly string[], nowMs: number): readonly string[] => {
  const fresh = new Set(
    entriesOf(args)
      .filter((entry) => isFresh(entry, nowMs))
      .map((entry) => entry.arg),
  );
  return args.filter((a) => !a.startsWith(RETITLE_FLAG) || fresh.has(a));
};

/** This restart's record argument. */
export const recordArg = (title: string, nowMs: number): string =>
  `${RETITLE_FLAG}${String(nowMs)}:${Buffer.from(title, 'utf8').toString('base64url')}`;

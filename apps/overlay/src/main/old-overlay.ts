// The old-overlay check (S6 R28): with APT Plus.exe running the overlay registers no hotkey and shows one notice.
import { execFile } from 'node:child_process';
import type { Result } from '@exile-workbench/contracts';

// An absolute path, never a PATH lookup a planted tasklist.exe would answer.
const TASKLIST = 'C:\\Windows\\System32\\tasklist.exe';
const TASKLIST_TIMEOUT_MS = 10_000;

/** Adapter: the process list as CSV text, one hidden tasklist run bounded at 10000 ms, for the start's one check. */
export const systemProcesses = async (): Promise<Result<string, string>> =>
  new Promise((done) => {
    execFile(
      TASKLIST,
      ['/fo', 'csv', '/nh'],
      { windowsHide: true, timeout: TASKLIST_TIMEOUT_MS, encoding: 'utf8' },
      (error, stdout) => {
        done(error === null ? { ok: true, value: stdout } : { ok: false, error: error.message });
      },
    );
  });

const OLD_OVERLAY_PROCESS = 'apt plus.exe';

export const OLD_OVERLAY_NOTICE =
  'the old APT Plus overlay is running: close it, then restart Exile Workbench';

/** What the check decided: hotkeys registered, or the notice shown in their place. */
export type OldOverlayOutcome = 'hotkeys' | 'old-overlay';

// `tasklist /fo csv /nh` prints one row per process, the image name first: "APT Plus.exe","1234",...
const imageNameOf = (row: string): string | null => /^"([^"]*)"/u.exec(row.trim())?.[1] ?? null;

const runsOldOverlay = (csv: string): boolean =>
  csv.split(/\r?\n/u).some((row) => imageNameOf(row)?.toLowerCase() === OLD_OVERLAY_PROCESS);

/** Registers the hotkeys unless the old overlay runs; a process list that cannot be read is logged and does not block. */
export const guardOldOverlay = async (deps: {
  readonly tasklist: () => Promise<Result<string, string>>;
  readonly registerHotkeys: () => void;
  readonly showNotice: (text: string) => void;
  readonly log: (line: string) => void;
}): Promise<OldOverlayOutcome> => {
  const list = await deps.tasklist();
  if (!list.ok) {
    deps.log(`old-overlay: process list unreadable, hotkeys registered: ${list.error}`);
  } else if (runsOldOverlay(list.value)) {
    deps.log('old-overlay: APT Plus.exe runs, no hotkey registered');
    deps.showNotice(OLD_OVERLAY_NOTICE);
    return 'old-overlay';
  }
  deps.registerHotkeys();
  return 'hotkeys';
};

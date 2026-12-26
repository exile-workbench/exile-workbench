// Logs rows (S15a R18): the table rows of a logs answer, its notes and the UTC day label. Pure: no Vue, no clock.
import type { LogLevelWord, LogsAnswer } from '@exile-workbench/contracts';
import { fmtClockSec } from '../../shell/time.ts';
import { countText, MISSING } from '../shared/text.ts';

/** A kit Badge variant. */
type Tone = 'muted' | 'warn' | 'danger';

export type LogRow = {
  readonly key: number;
  readonly clock: string;
  readonly level: LogLevelWord;
  readonly tone: Tone;
  readonly module: string;
  readonly msg: string;
  /** The rest without its request ids: those are the drill buttons beside it. */
  readonly rest: string;
  /** The message and the whole rest as one line: the cell's tooltip. */
  readonly text: string;
  /** The ids of the `reqId=<id>` tokens of `rest`, in order. */
  readonly reqIds: readonly string[];
};

export type LogNote = { readonly text: string; readonly variant: 'warn' | 'muted' };

/** The level picks of the screen's ToggleGroup, each a minimum. */
export const LEVEL_PICKS = ['debug', 'info', 'warn', 'error'] as const;

const TONE: Readonly<Record<LogLevelWord, Tone>> = {
  trace: 'muted',
  debug: 'muted',
  info: 'muted',
  warn: 'warn',
  error: 'danger',
  fatal: 'danger',
} as const;

const MIB = 1048576;

const REQ_ID = /(?:^|\s)reqId=(\S+)/gu;
const reqIdsOf = (rest: string): readonly string[] =>
  [...rest.matchAll(REQ_ID)].flatMap((m) => (m[1] === undefined ? [] : [m[1]]));

/** One row per line, in the answer's order (oldest first). */
export const logRows = (answer: LogsAnswer): readonly LogRow[] =>
  answer.lines.map((l) => {
    const msg = l.msg ?? '';
    return {
      key: l.offset,
      clock: fmtClockSec(l.time),
      level: l.level,
      tone: TONE[l.level],
      module: l.module ?? MISSING,
      msg,
      rest: l.rest.replaceAll(REQ_ID, '').trim(),
      text: [msg, l.rest].filter((part) => part !== '').join(' '),
      reqIds: reqIdsOf(l.rest),
    };
  });

/** The truncated and unreadable notes, none when the scan was whole and clean. */
export const logNotes = (answer: LogsAnswer): readonly LogNote[] => [
  ...(answer.truncated
    ? [
        {
          text: `stopped after ${String(Math.round(answer.scannedBytes / MIB))} MiB, older lines not read`,
          variant: 'warn' as const,
        },
      ]
    : []),
  ...(answer.unreadable > 0
    ? [
        {
          text: `${countText(answer.unreadable)} unreadable lines skipped`,
          variant: 'muted' as const,
        },
      ]
    : []),
];

/** `YYYY-MM-DD` as `DD.MM.YYYY`, by slicing: a file's day is a UTC day, never shifted to local time. */
export const dayLabel = (day: string): string =>
  `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`;

// Status rows (S15a R6-R10): the Daemon, Modules, Workers, Store and Trade and data panels from one /status answer and its read time. Pure: no Vue, no clock.
import {
  GGG_SCHEMA_NAMES,
  type BankStatus,
  type HubGame,
  type ModuleState,
  type Status,
  type StoreHealth,
  type WorkerRow,
} from '@exile-workbench/contracts';
import { unsentReason } from '@exile-workbench/contracts/status';
import { GAME_LABEL, leagueOfGame } from '../../header-league.ts';
import { fmtAgo, fmtClock, fmtDateTime, fmtDuration, hasTime } from '../../shell/time.ts';
import { INCIDENT_TEXT, reservedOf } from '../budget/budget-view.ts';
import { jobName, NOT_RUN, outcomeChip, pausedText, type WordChip } from '../shared/job-words.ts';
import { countText, MISSING, shortRevision } from '../shared/text.ts';

/** A kit Badge variant. */
type Tone = WordChip['variant'];

/** A labelled row: a Badge when `variant` is set, plain text when null. */
export type StatusRow = {
  readonly label: string;
  readonly value: string;
  readonly variant: Tone | null;
  readonly note?: string;
  readonly tip?: string;
  /** The whole value a short one stands for: its hover and its copy. */
  readonly whole?: string;
};

/** A panel's rows, or its absent sentence. */
export type Pane<R> =
  | { readonly kind: 'rows'; readonly rows: readonly R[] }
  | { readonly kind: 'empty'; readonly text: string };

const HOUR_MS = 3600000;
const MIB = 1048576;

const text = (label: string, value: string): StatusRow => ({ label, value, variant: null });
const chip = (label: string, value: string, variant: Tone): StatusRow => ({
  label,
  value,
  variant,
});
const orMissing = (value: string): string => (value === '' ? MISSING : value);

/** PROPOSED 11.12.2026: a stored cookie the trade site refused, apart from no cookie at all. */
export const SESSION_REFUSED_TEXT = 'refused by the trade site';

const sessionRow = (s: Status): StatusRow => {
  if (s.session) {
    return chip('Session', 'cookie saved', 'pos');
  }
  return chip('Session', s.sessionRefused === true ? SESSION_REFUSED_TEXT : 'no session', 'warn');
};

// With no contact neither the trade site nor poe.ninja is asked for anything.
const sendingRows = (s: Status): readonly StatusRow[] => {
  const why = unsentReason(s.modules);
  return why === null ? [] : [{ ...chip('Sending', 'nothing is sent', 'warn'), note: why }];
};

const gameChip = (game: Status['game']): WordChip => {
  if (game.running === true) {
    const name = game.game === undefined ? 'game' : GAME_LABEL[game.game];
    return { text: `${name} running`, variant: 'warn' };
  }
  return { text: game.running === false ? 'closed' : 'unknown', variant: 'muted' };
};

const gameRow = (game: Status['game'], readAt: number): StatusRow => {
  const state = gameChip(game);
  const row = chip('Game', state.text, state.variant);
  return hasTime(game.reportedAtMs)
    ? { ...row, note: `reported ${fmtAgo(game.reportedAtMs, readAt)}` }
    : row;
};

/** The Daemon panel (R6): the league is the selected game's. */
export const statusRows = (s: Status, readAt: number, game: HubGame): readonly StatusRow[] => [
  text('Version', s.version),
  { ...text('Revision', shortRevision(s.revision)), whole: s.revision },
  text('Uptime', fmtDuration(s.uptimeMs)),
  s.ready ? chip('State', 'ready', 'pos') : chip('State', 'starting', 'warn'),
  text('Port', String(s.config.port)),
  text(`${GAME_LABEL[game]} league`, orMissing(leagueOfGame(game, s.config))),
  text('Account', orMissing(s.config.accountName)),
  sessionRow(s),
  ...sendingRows(s),
  gameRow(s.game, readAt),
];

export type ModuleRow = { readonly name: string; readonly state: WordChip; readonly error: string };

const MODULE_TONE: Readonly<Record<ModuleState, Tone>> = {
  ready: 'pos',
  starting: 'muted',
  failed: 'danger',
  off: 'muted',
} as const;

/** The Modules panel (R7): rows in wire order and the head's `<n> failed`, null when none failed. */
export const moduleRows = (
  s: Status,
): { readonly rows: readonly ModuleRow[]; readonly head: string | null } => {
  const failed = s.modules.filter((m) => m.state === 'failed').length;
  return {
    rows: s.modules.map((m) => ({
      name: m.name,
      state: { text: m.state, variant: MODULE_TONE[m.state] },
      error: m.error ?? MISSING,
    })),
    head: failed > 0 ? `${String(failed)} failed` : null,
  };
};

export type WorkerViewRow = {
  /** The job's own id, the name's hover. */
  readonly id: string;
  readonly name: string;
  readonly on: 'on' | 'off';
  readonly lastRun: string;
  readonly lastRunTip: string | null;
  readonly outcome: WordChip | null;
  readonly health: WordChip;
};

const healthChip = (w: WorkerRow, readAt: number): WordChip => {
  if (w.degraded) {
    const times = countText(w.consecutiveFailures);
    return { text: `failing, ${times} times in a row`, variant: 'danger' };
  }
  if (w.standDownUntilMs !== null && w.standDownUntilMs > readAt) {
    return { text: pausedText(w.standDownUntilMs), variant: 'warn' };
  }
  // Review W3: a job's own warning (a refused new-league rate) is not ok.
  return w.warning === undefined
    ? { text: 'ok', variant: 'muted' }
    : { text: w.warning, variant: 'warn' };
};

/** The Workers panel (R8), in wire order. */
export const workerRows = (s: Status, readAt: number): readonly WorkerViewRow[] =>
  s.workers.map((w) => ({
    id: w.name,
    name: jobName(w.name, w.game),
    on: w.enabled ? 'on' : 'off',
    lastRun: hasTime(w.lastTick) ? fmtAgo(w.lastTick, readAt) : NOT_RUN,
    lastRunTip: hasTime(w.lastTick) ? fmtDateTime(w.lastTick) : null,
    outcome: outcomeChip(w.lastOutcome),
    health: healthChip(w, readAt),
  }));

/** The failing workers: the Workers head's Badge while above 0. */
export const degradedCount = (s: Status): number => s.workers.filter((w) => w.degraded).length;

const QUICK_TONE: Readonly<Record<StoreHealth['quickCheck'], Tone>> = {
  ok: 'pos',
  failed: 'danger',
  pending: 'muted',
  skipped: 'muted',
} as const;

const flag = (
  label: string,
  state: { readonly good: boolean; readonly tip: string | null },
): StatusRow => {
  const { good, tip } = state;
  const row = good ? chip(label, 'yes', 'pos') : chip(label, 'no', 'danger');
  return tip === null ? row : { ...row, tip };
};

const counter = (label: string, n: number): StatusRow => ({
  label,
  value: countText(n),
  variant: n > 0 ? 'warn' : null,
});

/** The Store panel (R9). */
export const storeRows = (s: Status, game: HubGame): Pane<StatusRow> => {
  const st = game === 'poe1' ? (s.storePoe1 ?? null) : s.store;
  if (st === null) {
    return { kind: 'empty', text: 'no store in this answer' };
  }
  return {
    kind: 'rows',
    rows: [
      { ...text('Size', `${countText(st.bytes / MIB)} MB`), whole: st.path },
      flag('Reachable', { good: st.reachable, tip: st.error }),
      flag('Writable', { good: st.writable, tip: st.lastWriteError }),
      chip('Quick check', st.quickCheck, QUICK_TONE[st.quickCheck]),
      st.cleanStart ? chip('Clean start', 'yes', 'muted') : chip('Clean start', 'no', 'warn'),
      counter('Queued', st.queued),
      counter('Rejected', st.rejected),
      counter('Refused ops', st.refusedOps),
      counter('Torn tails', st.tornTails),
      counter('Unreadable lines', st.unreadableLines),
      counter('Long reads', st.longReads),
      counter('Meta failed', st.meta.failed),
    ],
  };
};

export type ViolationRow = {
  readonly schema: string;
  readonly count: string;
  readonly ago: string;
  readonly path: string;
};

const tooManyOf = (budget: BankStatus): number =>
  Object.values(budget.families).reduce((sum, f) => sum + (f?.tooManyRequests ?? 0), 0);

const timesText = (n: number): string => (n === 1 ? 'once' : `${countText(n)} times`);

const budgetPane = (budget: BankStatus | null, readAt: number): Pane<StatusRow> => {
  if (budget === null) {
    return { kind: 'empty', text: 'no bank in this answer' };
  }
  const bg = budget.backgroundSearches;
  const tooMany = tooManyOf(budget);
  const incident = budget.incidents[0];
  const recent = incident !== undefined && readAt - incident.tsMs < HOUR_MS ? incident : null;
  return {
    kind: 'rows',
    rows: [
      text(
        'Background searches',
        `${String(bg.used)} / ${String(bg.max)} per 1 h${reservedOf(bg)}`,
      ),
      ...(tooMany > 0
        ? [chip('Rate limits', `refused by the site ${timesText(tooMany)}`, 'danger')]
        : []),
      ...(recent === null
        ? []
        : [
            chip(
              'Recent incident',
              `${recent.family} ${INCIDENT_TEXT[recent.kind]} at ${fmtClock(recent.tsMs)}`,
              'warn',
            ),
          ]),
    ],
  };
};

const ageOf = (ms: number | null | undefined): string =>
  ms === null || ms === undefined ? MISSING : fmtDuration(ms);

const violationPane = (s: Status, readAt: number): Pane<ViolationRow> => {
  const rows = GGG_SCHEMA_NAMES.flatMap((schema) => {
    const v = s.contracts.violations[schema];
    return v === undefined
      ? []
      : [{ schema, count: countText(v.count), ago: fmtAgo(v.lastAtMs, readAt), path: v.lastPath }];
  });
  return rows.length === 0
    ? { kind: 'empty', text: 'no contract violations' }
    : { kind: 'rows', rows };
};

// PoE1's one dense pass holds its uniques: the overviews' own age is PoE2's alone (S17 R28).
const ninjaAges = (ninja: Status['ninja'], game: HubGame): readonly StatusRow[] =>
  game === 'poe1'
    ? [text('poe.ninja pass', ageOf(ninja?.poe1PassAgeMs))]
    : [
        text('poe.ninja pass', ageOf(ninja?.passAgeMs)),
        text('Unique overviews', ageOf(ninja?.uniquesAgeMs)),
      ];

/** The Trade and data panel (R10): the bank's part, the selected game's poe.ninja ages and the contract violations in schema-name order. */
export const tradeRows = (
  s: Status,
  readAt: number,
  game: HubGame,
): {
  readonly budget: Pane<StatusRow>;
  readonly ages: readonly StatusRow[];
  readonly violations: Pane<ViolationRow>;
} => ({
  budget: budgetPane(s.budget, readAt),
  ages: ninjaAges(s.ninja, game),
  violations: violationPane(s, readAt),
});

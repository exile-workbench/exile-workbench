// What one tick of the ninja job is due to do: idle, drop the pass under way, or download at a priority.
import type { LeagueId, NinjaPriceTable } from '@exile-workbench/contracts';
import { buildNinjaView } from '@exile-workbench/pricing';

/** A view read within this much monotonic time keeps the league of interest. */
const INTEREST_MS = 2700000;

/** A pass under way whose first grant is this old (monotonic) is dropped, so one row never mixes hours. */
const PASS_SPAN_MS = 3600000;

type DueState = {
  /** The game's league epoch, a row from before it not served; absent or null = none. */
  readonly notBeforeMs?: number | null;
  /** The one configured PoE2 league, read per tick. */
  readonly league: LeagueId | null;
  /** `ninja.enabled`. */
  readonly enabled: boolean;
  /** The league's newest stored row, `table` null when its prices do not read. */
  readonly newestRow: {
    readonly firstDownloadMs: number;
    readonly table: NinjaPriceTable | null;
    /** The row's `types` and `missing` together name every type. */
    readonly askedAll: boolean;
  } | null;
  /** The pass under way: its league, and the monotonic time of its first grant (null before one). */
  readonly underWay: { readonly league: LeagueId; readonly firstGrantMonoMs: number | null } | null;
  /** The last view read (monotonic), null when none. */
  readonly lastReadMonoMs: number | null;
  /** PoE2 presence: null is unknown, which counts as not running. */
  readonly gameRunning: boolean | null;
};

type Decision = {
  readonly act: 'idle' | 'drop' | 'download';
  readonly priority?: 'click' | 'background';
  readonly why: string;
};

type Now = { readonly monoMs: number; readonly wallMs: number };

type LeagueState = DueState & { readonly league: LeagueId };

const ofInterest = (state: DueState, monoMs: number): boolean =>
  state.gameRunning === true ||
  (state.lastReadMonoMs !== null && monoMs - state.lastReadMonoMs <= INTEREST_MS);

/**
 * The newest row read through the view's one freshness rule.
 * @returns null when no stored pass is servable, else whether it is due a refresh
 */
const servedRow = (state: LeagueState, wallMs: number): { readonly refreshDue: boolean } | null => {
  const view = buildNinjaView({
    league: state.league,
    newestRow: state.newestRow === null ? null : { id: 0, ...state.newestRow },
    heldCurrency: null,
    enabled: true,
    storeReason: null,
    fill: { state: 'idle', waitMs: null },
    wallMs,
    notBeforeMs: state.notBeforeMs ?? null,
  });
  return view.kind === 'ready' ? { refreshDue: view.refreshDue } : null;
};

// Interest lapsed drops the pass under way, never resumed. A pass spanning an hour starts again.
const stale = (state: LeagueState, monoMs: number): Decision | null => {
  if (!ofInterest(state, monoMs)) {
    return state.underWay === null
      ? { act: 'idle', why: 'no-interest' }
      : { act: 'drop', why: 'interest-lapsed' };
  }
  const grantMs = state.underWay?.firstGrantMonoMs ?? null;
  if (grantMs !== null && monoMs - grantMs >= PASS_SPAN_MS) {
    return { act: 'drop', why: 'pass-too-long' };
  }
  return null;
};

// A pass of another league is dropped unstored. Disabled sends nothing.
const held = (state: LeagueState, monoMs: number): Decision | null => {
  if (state.underWay !== null && state.underWay.league !== state.league) {
    return { act: 'drop', why: 'league-changed' };
  }
  if (!state.enabled) {
    return { act: 'idle', why: 'disabled' };
  }
  return stale(state, monoMs);
};

// A servable pass younger than an hour is not downloaded. Click while no stored pass is servable.
const due = (state: LeagueState, wallMs: number): Decision => {
  const served = servedRow(state, wallMs);
  // A row whose pass did not ask every type is refresh-due, so the rest join the next pass at background.
  const asked = state.newestRow?.askedAll === true;
  if (state.underWay === null && served !== null && !served.refreshDue && asked) {
    return { act: 'idle', why: 'fresh' };
  }
  const priority = served === null ? 'click' : 'background';
  return { act: 'download', priority, why: state.underWay === null ? 'pass-due' : 'under-way' };
};

export const decideTick = (state: DueState, now: Now): Decision => {
  const { league } = state;
  if (league === null) {
    return state.underWay === null
      ? { act: 'idle', why: 'no-league' }
      : { act: 'drop', why: 'league-changed' };
  }
  return held({ ...state, league }, now.monoMs) ?? due({ ...state, league }, now.wallMs);
};

/** A row's `first_download_ms`: its first answer's wall stamp, never after the row's `ts`. */
export const firstDownloadMsOf = (firstAnswerMs: number, tsMs: number): number =>
  Math.min(firstAnswerMs, tsMs);

// Storing a complete pass (S8 R10, R14, R31, S17 R5, R13): one ninja_passes row built once (prices v2, types and missing over
// NinjaType), a single insertPass in flight, a refused row held 300000 ms, one ninja.core-guard line per guarded rate.
import { createHash } from 'node:crypto';
import {
  NINJA_TYPES,
  type CurrencyId,
  type LeagueId,
  type NinjaExchangeOverview,
  type NinjaExchangeType,
  type NinjaPriceTable,
  type NinjaStashOverview,
  type NinjaType,
  type NinjaUniqueType,
  type Result,
} from '@exile-workbench/contracts';
import {
  checkNewLeagueRate,
  derivePriceTable,
  rebaseRefusal,
  spliceNinjaPass,
} from '@exile-workbench/pricing';
import type { ArchiveRef, NinjaPassRow, NinjaStore, StoreWriteError } from '@exile-workbench/store';
import type { MonotonicClock } from '@exile-workbench/workers';
import { firstDownloadMsOf } from './due.ts';
import { storedPassOf } from './start-read.ts';

/** R27, R31: a refused row waits this much monotonic time before its next `insertPass`. */
export const REFUSED_HOLD_MS = 300_000;

/** R13: the spike guard reads the 6 newest earlier rows of the league. */
const HISTORY_ROWS = 6;

/** S17 R25: the table version new rows carry. */
const PRICES_V = 2;

/** One pass to store: every column but the rowid (the store's NinjaPassInsert). */
type NinjaPassInsert = Parameters<NinjaStore['insertPass']>[0];

/** One answer that joined the pass: its body as received and the durable archive line it was written to (R10). */
type PassAnswer = {
  /** The exact UTF-8 text of the body bytes. */
  readonly body: string;
  readonly ref: ArchiveRef;
  /** Wall ms when it arrived (R8). */
  readonly wallMs: number;
} & (
  | { readonly type: NinjaExchangeType; readonly overview: NinjaExchangeOverview }
  | { readonly type: NinjaUniqueType; readonly overview: NinjaStashOverview }
);

/** A pass with nothing left to download: every type answered or given up (R6). */
type CompletePass = {
  readonly league: LeagueId;
  readonly answers: readonly PassAnswer[];
  /** The types given up for the pass. */
  readonly missing: readonly NinjaType[];
};

/** The pass's Currency body derived alone, as the view serves it while no row holds it (R15, R31). */
type HeldRates = {
  readonly league: LeagueId;
  readonly downloadedMs: number;
  readonly table: NinjaPriceTable;
};

type StoreLog = {
  readonly info: (fields: Readonly<Record<string, unknown>>) => void;
  readonly warn: (fields: Readonly<Record<string, unknown>>) => void;
};

type PassStoreDeps = {
  readonly store: Pick<NinjaStore, 'insertPass' | 'newest'>;
  /** The job's monotonic clock: the refusal's stamp the hold runs from (R27). */
  readonly clock: Pick<MonotonicClock, 'now'>;
  /** Epoch ms, the wall clock adapter: the row's `ts` only. */
  readonly wallMs: () => number;
  /** Trade id to the `refName` of its Currency item; absent = an empty map (Task 18). */
  readonly tradeTagToRefName?: () => ReadonlyMap<CurrencyId, string>;
  /** The runtime's `onStored`: a row committed. */
  readonly onStored: (row: NinjaPassRow) => void;
  /** The runtime's `onHeld`: a refused row leaves its Currency rates served as `held`. */
  readonly onHeld: (held: HeldRates) => void;
  readonly logger: StoreLog;
  /**
   * S37 R11 (10.12.2026): the rates fallback's exalted per divine of a league, read only for a pass with fewer than 3
   * earlier passes, answering null when none is held. Required (review W10): `null` = no check, written out where a
   * test or a caller wants the pass stored as before, so a dropped wire fails tsc.
   */
  readonly independentRate: ((league: LeagueId) => number | null) | null;
  /** S16 A16: the game's league epoch; rows downloaded before it are no history of the league. Absent = none. */
  readonly notBeforeMs: () => number | null;
};

/**
 * `not-rebased`: the pass holds an exalted-quoted answer at a rate the core guard clamps (S37 R11): drop it.
 * `rate-refused`: a new league's pass more than 2x off the independent rate (S37 R11, 10.12.2026): drop it.
 */
type SubmitAnswer = 'stored' | 'pending' | 'refused' | 'not-rebased' | 'rate-refused';

/** The pass being stored: its row, built once, so a retry writes the same row (R31). */
type Entry = {
  readonly key: string;
  readonly row: NinjaPassInsert;
  readonly held: HeldRates;
  /** S17 R13: the rates the derivation guarded, logged once the row commits. */
  readonly core: NinjaPriceTable['core'];
};

/** A pass's entry, or why it is not stored: S37 R11's clamped re-base, or (10.12.2026) a new league's rate refused. */
type Gated =
  | { readonly kind: 'entry'; readonly entry: Entry }
  | { readonly kind: 'not-rebased' }
  | { readonly kind: 'rate-refused'; readonly why: string };

/** The one pass being stored and how far it got. */
type State = {
  current: Entry | null;
  /** The current pass's row id once committed. */
  storedId: number | null;
  /** A refusal not yet answered by `submit`: the next call answers `refused` once. */
  refusalUnseen: boolean;
  inFlight: boolean;
  /** Bumped by `drop`: an `insertPass` started under an older generation settles ignored. */
  generation: number;
  /** No `insertPass` starts before this monotonic time (R27). */
  retryAtMs: number;
};

const sha256Hex = (text: string): string =>
  createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');

const inTableOrder = (answers: readonly PassAnswer[]): PassAnswer[] =>
  answers.toSorted((a, b) => NINJA_TYPES.indexOf(a.type) - NINJA_TYPES.indexOf(b.type));

/** A pass is known by its league and the archive lines it points at: each line is written once. */
const keyOf = (pass: CompletePass): string =>
  [
    pass.league,
    ...inTableOrder(pass.answers).map((a) => `${a.type}@${a.ref.file}:${String(a.ref.offset)}`),
  ].join('\n');

const currencyOf = (pass: CompletePass): PassAnswer => {
  const currency = pass.answers.find((a) => a.type === 'Currency');
  if (currency === undefined) {
    throw new Error('a complete ninja pass holds a Currency answer (R5)');
  }
  return currency;
};

type History = readonly (NinjaPriceTable | null)[];

/** Amendment 11.12.2026 (S37 R11): `firstRefusal` is true once per change of a league to refused (one warn line). */
type Deps = PassStoreDeps & { readonly firstRefusal: (league: LeagueId) => boolean };

/** R13: the earlier rows' tables, newest first, or null (logged) on a failed read. */
const historyReadOf = (deps: PassStoreDeps, league: LeagueId): History | null => {
  const read = deps.store.newest(league, HISTORY_ROWS);
  if (!read.ok) {
    deps.logger.warn({ event: 'ninja.history-unread', league, detail: read.error.detail });
    return null;
  }
  // A16: a row from before the league epoch priced another economy under this league name.
  const notBeforeMs = deps.notBeforeMs() ?? -Infinity;
  return read.value
    .map(storedPassOf)
    .filter((pass) => pass.firstDownloadMs >= notBeforeMs)
    .map((pass) => pass.table);
};

/** A failed read guards nothing (fail-open on thin history, D2). */
const historyOf = (deps: PassStoreDeps, league: LeagueId): History =>
  historyReadOf(deps, league) ?? [];

/** S37 R11 (10.12.2026): the independent rate, or null when the read throws (logged): never a crashed pass. */
const independentOf = (deps: PassStoreDeps, league: LeagueId): number | null => {
  let rate: number | null = null;
  try {
    rate = deps.independentRate?.(league) ?? null;
  } catch (error: unknown) {
    const cause = error instanceof Error ? error.message : String(error);
    deps.logger.warn({ event: 'ninja.independent-rate-unread', league, cause });
  }
  return rate;
};
/** The new-league check over the derived table: the table to store (marked when unconfirmed), or the refusal's reason. */
const checkedOf = (
  deps: PassStoreDeps,
  league: LeagueId,
  o: { readonly prices: NinjaPriceTable; readonly history: History | null },
): { readonly prices: NinjaPriceTable } | { readonly why: string } => {
  // Review W8, D2: an unread history is no evidence of a new league: the check is skipped, as the core guard is.
  if (deps.independentRate === null || o.history === null) {
    return { prices: o.prices };
  }
  const check = checkNewLeagueRate({
    league,
    exaltedPerDivine: o.prices.exaltedPerDivine,
    history: o.history,
    independent: () => independentOf(deps, league),
  });
  switch (check.kind) {
    case 'refused':
      return { why: check.why };
    case 'unconfirmed':
      return { prices: { ...o.prices, unconfirmed: { earlierPasses: check.earlierPasses } } };
    case 'settled':
    case 'agrees':
      return { prices: o.prices };
  }
};

/**
 * Review W7: a Currency's held table under the new-league check before it is served (R15): null (logged) = refused,
 * not held; marked when unconfirmed; unchanged for a settled league or an unread history.
 */
const heldChecked = (
  deps: Deps,
  league: LeagueId,
  table: NinjaPriceTable,
): NinjaPriceTable | null => {
  const checked = checkedOf(deps, league, { prices: table, history: historyReadOf(deps, league) });
  if ('why' in checked) {
    if (deps.firstRefusal(league)) {
      deps.logger.warn({ event: 'ninja.new-league-refused', league, why: checked.why, held: true });
    }
    return null;
  }
  return checked.prices;
};
const entryOf = (
  deps: PassStoreDeps,
  pass: CompletePass,
  rebaseRefused?: NonNullable<NinjaPriceTable['rebaseRefused']>,
): Gated => {
  const ordered = inTableOrder(pass.answers);
  const currency = currencyOf(pass);
  const currencySha256 = sha256Hex(currency.body);
  const tradeTagToRefName = deps.tradeTagToRefName?.() ?? new Map<CurrencyId, string>();
  const history = historyReadOf(deps, pass.league);
  const checked = checkedOf(deps, pass.league, {
    prices: derivePriceTable({
      bodies: ordered,
      currencySha256,
      tradeTagToRefName,
      history: history ?? [],
      ...(rebaseRefused === undefined ? {} : { rebaseRefused }),
    }),
    history,
  });
  if ('why' in checked) {
    return { kind: 'rate-refused', why: checked.why };
  }
  const { prices } = checked;
  const ts = deps.wallMs();
  const firstDownloadMs = firstDownloadMsOf(Math.min(...ordered.map((a) => a.wallMs)), ts);
  const missing = NINJA_TYPES.filter((t) => pass.missing.includes(t));
  const row: NinjaPassInsert = {
    league: pass.league,
    ts,
    first_download_ms: firstDownloadMs,
    currency_sha256: currencySha256,
    divine_chaos: prices.divineChaos,
    exalted_per_divine: prices.exaltedPerDivine,
    types: JSON.stringify(ordered.map((a) => a.type)),
    missing: JSON.stringify(missing),
    parts: JSON.stringify(Object.fromEntries(ordered.map((a) => [a.type, a.ref]))),
    prices_v: PRICES_V,
    prices: JSON.stringify(prices),
    payload: spliceNinjaPass({
      league: pass.league,
      firstDownloadMs,
      overviews: ordered,
      missing,
    }),
  };
  // Review W7: a refused write serves the held rates (R31), marked as the stored table is.
  const heldTable = {
    ...derivePriceTable({ bodies: [currency], currencySha256, tradeTagToRefName, history: [] }),
    ...(prices.unconfirmed === undefined ? {} : { unconfirmed: prices.unconfirmed }),
  };
  const entry = {
    key: keyOf(pass),
    row,
    held: { league: pass.league, downloadedMs: currency.wallMs, table: heldTable },
    core: prices.core,
  };
  return { kind: 'entry', entry };
};

/** S37 R11 (10.12.2026): a new league's pass refused by the independent rate is logged with its reason. */
const loggedRateRefusal = (deps: Deps, league: LeagueId, gated: Gated): Gated => {
  if (gated.kind === 'rate-refused' && deps.firstRefusal(league)) {
    deps.logger.warn({ event: 'ninja.new-league-refused', league, why: gated.why });
  }
  return gated;
};

/**
 * S37 R11 (review C1): the pass's entry, or why it is refused (logged): an exalted rate the core guard clamps fails it
 * closed (`not-rebased`), a new league's rate more than 2x off the independent rate (`rate-refused`).
 */
const entryUnlessRefused = (deps: Deps, pass: CompletePass): Gated => {
  const refusal = rebaseRefusal({ bodies: pass.answers, history: historyOf(deps, pass.league) });
  if (refusal === null) {
    return loggedRateRefusal(deps, pass.league, entryOf(deps, pass));
  }
  const { scope, types, why } = refusal;
  deps.logger.warn({ event: 'ninja.rebase-refused', league: pass.league, scope, types, why });
  if (scope === 'pass') {
    return { kind: 'not-rebased' };
  }
  // Review NC1: only the exalted-quoted types leave the pass (given up, as main gives up any failed type); the rest is
  // stored, so the guarded row records `core.raw` and the guard's band follows a real move on the next pass.
  const kept: CompletePass = {
    league: pass.league,
    answers: pass.answers.filter((a) => !types.includes(a.type)),
    missing: [...pass.missing, ...types],
  };
  const marked = { exaltedPerDivine: refusal.raw, types };
  const gated = loggedRateRefusal(deps, pass.league, entryOf(deps, kept, marked));
  // The key stays the downloaded pass's, so the next submit of the same pass finds it current.
  return gated.kind === 'entry'
    ? { kind: 'entry', entry: { ...gated.entry, key: keyOf(pass) } }
    : gated;
};

/** `pending` with an insert in flight, `not-rebased` or `rate-refused` for a refused new pass, else null once current. */
const gateOf = (
  o: {
    readonly deps: Deps;
    readonly state: State;
    readonly replace: (next: Entry | null) => void;
  },
  pass: CompletePass,
): 'pending' | Exclude<Gated['kind'], 'entry'> | null => {
  if (o.state.inFlight || o.state.current?.key === keyOf(pass)) {
    return o.state.inFlight ? 'pending' : null;
  }
  const gated = entryUnlessRefused(o.deps, pass);
  if (gated.kind !== 'entry') {
    return gated.kind;
  }
  o.replace(gated.entry);
  return null;
};

/** S17 R13: one warn line per guarded core rate, chaos before exalted, once the row committed. */
const logCoreGuard = (deps: PassStoreDeps, entry: Entry): void => {
  for (const rate of ['chaos', 'exalted'] as const) {
    const guard = entry.core?.[rate];
    if (guard !== undefined) {
      deps.logger.warn({
        event: 'ninja.core-guard',
        league: entry.row.league,
        rate,
        raw: guard.raw,
        bound: guard.bound,
      });
    }
  }
};

/** R31: held rates no row holds are lost: one line names them. */
const logDropped = (deps: PassStoreDeps, entry: Entry): void => {
  deps.logger.warn({
    event: 'ninja.held-dropped',
    league: entry.held.league,
    downloadedMs: entry.held.downloadedMs,
    bodySha256: entry.held.table.currencySha256,
  });
};

/** R31: the refused pass stays in memory, its Currency rates served held. */
const noteRefused = (deps: PassStoreDeps, entry: Entry, error: StoreWriteError): void => {
  deps.logger.warn({
    event: 'ninja.store-refused',
    league: entry.row.league,
    code: error.code,
    detail: error.detail,
  });
  deps.onHeld(entry.held);
};

const initialState = (): State => ({
  current: null,
  storedId: null,
  refusalUnseen: false,
  inFlight: false,
  generation: 0,
  retryAtMs: Number.NEGATIVE_INFINITY,
});

/** One `insertPass` answer: `generation` is the one it started under. */
type Settled = {
  readonly entry: Entry;
  readonly generation: number;
  readonly result: Result<{ id: number }, StoreWriteError>;
};

const settle = (deps: PassStoreDeps, state: State, settled: Settled): void => {
  const { entry, result } = settled;
  Object.assign(state, { inFlight: false });
  const current = settled.generation === state.generation;
  if (result.ok) {
    // A row committed after its pass was dropped is still the league's newest row: the memo follows it (R15).
    const { id } = result.value;
    if (current) {
      Object.assign(state, { storedId: id });
    }
    deps.logger.info({ event: 'ninja.stored', league: entry.row.league, id });
    logCoreGuard(deps, entry);
    deps.onStored({ ...entry.row, id });
    return;
  }
  if (!current) {
    // A dropped pass's refusal holds nothing: its rates and its hold would land on the next pass.
    deps.logger.info({
      event: 'ninja.store-ignored',
      league: entry.row.league,
      code: result.error.code,
    });
    return;
  }
  // The same row waits out the hold (R27).
  Object.assign(state, { refusalUnseen: true, retryAtMs: deps.clock.now() + REFUSED_HOLD_MS });
  noteRefused(deps, entry, result.error);
};

/** Amendment 11.12.2026 (S37 R11): the league last warned as refused; a row the league stores clears it. */
const withRefusalSlot = (outer: PassStoreDeps) => {
  const slot: { refused: string | null } = { refused: null };
  const firstRefusal = (league: string): boolean => {
    const first = slot.refused !== league;
    slot.refused = league;
    return first;
  };
  const onStored = (row: NinjaPassRow): void => {
    slot.refused = slot.refused === row.league ? null : slot.refused;
    outer.onStored(row);
  };
  return { ...outer, firstRefusal, onStored } satisfies Deps;
};

/**
 * `submit(pass, monoMs)`: `stored` once a row holds the pass, `refused` once per store refusal (the tick fails, R27),
 * else `pending` (an `insertPass` in flight or the refused row's hold).
 */
export const createPassStore = (outer: PassStoreDeps) => {
  const deps = withRefusalSlot(outer);
  const state = initialState();

  /** R10: the one `insertPass` in flight; its answer arrives through `settle`, never twice. */
  const startInsert = (entry: Entry): void => {
    state.inFlight = true;
    const { generation } = state;
    deps.store.insertPass(entry.row).then(
      (result) => {
        settle(deps, state, { entry, generation, result });
      },
      (error: unknown) => {
        const detail = error instanceof Error ? error.message : 'insertPass rejected';
        const result = { ok: false, error: { code: 'store.write', detail } } as const;
        settle(deps, state, { entry, generation, result });
      },
    );
  };

  /** Replaces the current pass; its held rates, if no row holds them, are logged as dropped (R31). */
  const replace = (next: Entry | null): void => {
    if (state.current !== null && state.storedId === null) {
      logDropped(deps, state.current);
    }
    Object.assign(state, { current: next, storedId: null, refusalUnseen: false });
  };

  const submit = (pass: CompletePass, monoMs: number): SubmitAnswer => {
    const early = gateOf({ deps, state, replace }, pass);
    if (early !== null) {
      return early;
    }
    if (state.storedId !== null) {
      return 'stored';
    }
    if (state.refusalUnseen) {
      state.refusalUnseen = false;
      return 'refused';
    }
    const { current } = state;
    if (current === null || monoMs < state.retryAtMs) {
      return 'pending';
    }
    startInsert(current);
    return 'pending';
  };

  /**
   * The pass under way is dropped (R2, R8, R9): the job logs its held rates from the runtime, once (R31). An insert
   * in flight stays the one in flight (R10): a committed row still moves the memo, a refusal is ignored. The hold
   * belongs to the refused row (R27, R31), so the next pass's first insert waits for none.
   */
  const drop = (): void => {
    Object.assign(state, {
      current: null,
      storedId: null,
      refusalUnseen: false,
      retryAtMs: Number.NEGATIVE_INFINITY,
      generation: state.generation + 1,
    });
  };

  const checkHeld = (league: LeagueId, table: NinjaPriceTable): NinjaPriceTable | null =>
    heldChecked(deps, league, table);

  return { submit, drop, checkHeld };
};

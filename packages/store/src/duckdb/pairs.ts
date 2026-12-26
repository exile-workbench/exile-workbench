// The new-arm candidate queries (S18 R15-R18, S30 R9): SELECTs over the s_ tables that pick the graded checks, the window counts and each truth source's candidates; pricing makes the pairs (D-S18P-3).
import { PRICE_RUN_VERSION, type Game } from '@exile-workbench/contracts';
import type { GradingDb } from './open.ts';

/** A graded check (R15): its band low and rates in chaos. */
export type CheckRow = {
  readonly id: number;
  readonly ts: number;
  readonly kind: string;
  readonly itemHash: string;
  readonly itemText: string;
  readonly category: string | null;
  readonly rulesV: number | null;
  readonly low: number;
  readonly rateDivine: number;
  /** Null on a PoE1 check whose pass held no exalted rate, never on a PoE2 one. */
  readonly rateExalted: number | null;
  readonly modVector: string | null;
};

export type VanishCandidate = {
  readonly priorCheckId: number;
  readonly modVector: string;
  readonly askChaos: number | null;
  /** The prior check when it is graded, else null. */
  readonly check: CheckRow | null;
};

/** S30 R9: a PoE1 scan vanish whose listing no market vanish holds. */
export type ScanVanishCandidate = {
  readonly listingId: string;
  readonly askAmount: number | null;
  readonly askCurrency: string | null;
  /** The newest graded check of its query id before it, null with none. */
  readonly check: CheckRow | null;
};

export type LedgerCandidate = {
  readonly listingId: string;
  readonly soldAt: number;
  readonly priceAmount: number;
  readonly priceCurrency: string;
  /** R17: an imported sale (`archive_file` under `export-pg/`). */
  readonly exported: boolean;
  /** A market-watch run of the listing at or before the sale exists. */
  readonly matched: boolean;
  /** That newest run's check when it is graded, else null. */
  readonly check: CheckRow | null;
};

export type WindowCounts = {
  readonly byStatus: Readonly<Record<string, number>>;
  readonly exported: number;
};

// R15: the population a new-arm grade reads. Its one `?` binds PRICE_RUN_VERSION (GRADED_PARAMS).
const GRADED_BASE = `kind IN ('run', 'reprice') AND answer_v = ? AND status = 'ok'
  AND band_low > 0 AND rate_divine > 0`;
// S30 R9: a PoE1 run needs the divine rate only, so the exalted term alone is dropped.
const GRADED: Readonly<Record<Game, string>> = {
  poe1: GRADED_BASE,
  poe2: `${GRADED_BASE} AND rate_exalted > 0`,
} as const;
const GRADED_PARAMS = [PRICE_RUN_VERSION] as const;

const CHECK_COLUMNS = `id, ts, kind, item_hash AS "itemHash", item_text AS "itemText", category,
  rules_v AS "rulesV", band_low AS low, rate_divine AS "rateDivine", rate_exalted AS "rateExalted",
  mod_vector AS "modVector"`;

export const gradedChecks = async (
  db: GradingDb,
  game: Game = 'poe2',
): Promise<readonly CheckRow[]> =>
  db.all<CheckRow>(
    `SELECT ${CHECK_COLUMNS} FROM s_price_checks WHERE ${GRADED[game]} ORDER BY id`,
    GRADED_PARAMS,
  );

const checkMap = async (db: GradingDb, game: Game): Promise<ReadonlyMap<number, CheckRow>> =>
  new Map((await gradedChecks(db, game)).map((c) => [c.id, c]));

/** R15: every row whose answer_v is not 0 by status (NULL = refused), the answer_v 0 rows once as exported. */
export const windowCounts = async (db: GradingDb): Promise<WindowCounts> => {
  const rows = await db.all<{ status: string; n: number }>(
    `SELECT coalesce(status, 'refused') AS status, count(*) AS n FROM s_price_checks
     WHERE answer_v IS DISTINCT FROM 0 GROUP BY ALL ORDER BY status`,
  );
  const exported = await db.all<{ n: number }>(
    'SELECT count(*) AS n FROM s_price_checks WHERE answer_v = 0',
  );
  return {
    byStatus: Object.fromEntries(rows.map((r) => [r.status, r.n])),
    exported: exported[0]?.n ?? 0,
  };
};

/** R16: each vanish row with its prior check when that check is graded. */
export const vanishCandidates = async (
  db: GradingDb,
  game: Game = 'poe2',
): Promise<readonly VanishCandidate[]> => {
  const checks = await checkMap(db, game);
  const rows = await db.all<{ priorCheckId: number; modVector: string; askChaos: number | null }>(
    `SELECT prior_check_id AS "priorCheckId", mod_vector AS "modVector", ask_chaos AS "askChaos"
     FROM s_market_vanishes ORDER BY prior_check_id, listing_id`,
  );
  return rows.map((r) => ({ ...r, check: checks.get(r.priorCheckId) ?? null }));
};

/**
 * S30 R9: per scan vanish the newest graded PoE1 check of its query id before it (ties by the larger id), each listing
 * once, none a market vanish holds (one listing counts once across both tables) and none the user's own (an own ask is
 * his price off our answer, the echo rule). PoE1's snapshot only.
 */
export const scanVanishCandidates = async (
  db: GradingDb,
): Promise<readonly ScanVanishCandidate[]> => {
  const checks = await checkMap(db, 'poe1');
  const rows = await db.all<{
    listingId: string;
    askAmount: number | null;
    askCurrency: string | null;
    checkId: number | null;
  }>(
    `SELECT v.listing_id AS "listingId", v.ask_amount AS "askAmount", v.ask_currency AS "askCurrency",
       c.id AS "checkId"
     FROM s_scan_vanishes v
     LEFT JOIN (SELECT id, ts, query_id FROM s_price_checks WHERE ${GRADED.poe1}) c
       ON c.query_id = v.query_id AND c.ts < v.ts
     WHERE NOT EXISTS (SELECT 1 FROM s_market_vanishes m WHERE m.listing_id = v.listing_id)
       AND NOT EXISTS (SELECT 1 FROM s_my_listings o WHERE o.listing_id = v.listing_id)
     QUALIFY row_number() OVER (PARTITION BY v.listing_id ORDER BY c.ts DESC NULLS LAST, c.id DESC NULLS LAST, v.ts DESC) = 1
     ORDER BY c.id NULLS LAST, v.listing_id`,
    GRADED_PARAMS,
  );
  return rows.map(({ checkId, ...row }) => ({
    ...row,
    check: checkId === null ? null : (checks.get(checkId) ?? null),
  }));
};

/** R17: per sale the newest run of its listing with ts at or before sold_at, ties by the larger check_id. */
export const ledgerCandidates = async (
  db: GradingDb,
  game: Game = 'poe2',
): Promise<readonly LedgerCandidate[]> => {
  const checks = await checkMap(db, game);
  const rows = await db.all<{
    listingId: string;
    soldAt: number;
    priceAmount: number;
    priceCurrency: string;
    exported: boolean;
    checkId: number | null;
  }>(
    `SELECT s.listing_id AS "listingId", s.sold_at AS "soldAt", s.price_amount AS "priceAmount",
       s.price_currency AS "priceCurrency", starts_with(s.archive_file, 'export-pg/') AS exported,
       r.check_id AS "checkId"
     FROM (SELECT *, row_number() OVER (ORDER BY sold_at, listing_id) AS sale_n FROM s_merchant_sales) s
     LEFT JOIN s_market_watch_runs r ON r.listing_id = s.listing_id AND r.ts <= s.sold_at
     QUALIFY row_number() OVER (PARTITION BY s.sale_n ORDER BY r.ts DESC NULLS LAST, r.check_id DESC NULLS LAST) = 1
     ORDER BY s.sale_n`,
  );
  return rows.map(({ checkId, ...sale }) => ({
    ...sale,
    matched: checkId !== null,
    check: checkId === null ? null : (checks.get(checkId) ?? null),
  }));
};

/** An earlier check's band.low of the note's item hash and the rates it was shown under. */
type EarlierBand = {
  readonly ts: number;
  readonly low: number;
  readonly rateDivine: number | null;
  readonly rateExalted: number | null;
};

export type NoteCandidate = CheckRow & { readonly earlier: readonly EarlierBand[] };

/**
 * R18: per item hash the latest graded run (by ts, then id) whose item text holds a Note line, with every
 * band.low of its hash shown before it (any kind or status), for the echo test (C-S1).
 */
export const noteCandidates = async (
  db: GradingDb,
  game: Game = 'poe2',
): Promise<readonly NoteCandidate[]> => {
  const notes = await db.all<CheckRow>(
    `SELECT ${CHECK_COLUMNS} FROM s_price_checks
     WHERE ${GRADED[game]} AND kind = 'run' AND regexp_matches(item_text, '(^|\\n)Note: ')
     QUALIFY row_number() OVER (PARTITION BY item_hash ORDER BY ts DESC, id DESC) = 1
     ORDER BY id`,
    GRADED_PARAMS,
  );
  const bands = await db.all<EarlierBand & { readonly noteId: number }>(
    `SELECT n.id AS "noteId", e.ts, e.band_low AS low, e.rate_divine AS "rateDivine",
       e.rate_exalted AS "rateExalted"
     FROM s_price_checks e JOIN s_price_checks n ON n.item_hash = e.item_hash AND e.ts < n.ts
     WHERE e.band_low > 0 AND n.id IN (SELECT unnest(?::BIGINT[]))
     ORDER BY n.id, e.ts, e.id`,
    [JSON.stringify(notes.map((n) => n.id))],
  );
  return notes.map((note) => ({
    ...note,
    earlier: bands
      .filter((b) => b.noteId === note.id)
      .map(({ ts, low, rateDivine, rateExalted }) => ({ ts, low, rateDivine, rateExalted })),
  }));
};

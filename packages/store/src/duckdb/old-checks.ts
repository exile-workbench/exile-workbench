// The old-arm candidate queries (S18 R19-R21): the exported old checks loaded into o_checks, one row per id by the newest exportedAt (o_latest), and the old-note and harvest picks.
import type { DbCell, GradingDb } from './open.ts';

/** The members of pricing's OldCheck the queries read (a structural copy, D-S18P-3). */
export type OldCheckRow = {
  readonly id: number;
  readonly ts: number;
  readonly league: string | null;
  readonly category: string;
  readonly key: string | null;
  readonly item: string;
  readonly purpose: string | null;
  readonly listingId: string | null;
  readonly note: string | null;
  readonly httpStatus: number | null;
  readonly status: string | null;
  readonly replay: boolean;
  readonly low: number | null;
  readonly rates: { readonly divine: number; readonly exalted: number } | null;
};

/** One stream line's check with the line's envelope stamp and its JSONL pointer. */
export type OldCheckLine = {
  readonly check: OldCheckRow;
  readonly exportedAt: number;
  readonly file: string;
  readonly offset: number;
};

export type OldCandidate = {
  readonly id: number;
  readonly ts: number;
  readonly category: string;
  readonly key: string | null;
  readonly item: string;
  readonly listingId: string | null;
  readonly note: string | null;
  readonly low: number | null;
  readonly rateDivine: number | null;
  readonly rateExalted: number | null;
};

export type HarvestCandidate = OldCandidate & {
  readonly askTs: number | null;
  readonly askAmount: number | null;
  readonly askCurrency: string | null;
};

const COLUMNS = [
  ['id', 'BIGINT'],
  ['ts', 'BIGINT'],
  ['league', 'VARCHAR'],
  ['category', 'VARCHAR'],
  ['key', 'VARCHAR'],
  ['item', 'VARCHAR'],
  ['purpose', 'VARCHAR'],
  ['listing_id', 'VARCHAR'],
  ['note', 'VARCHAR'],
  ['http_status', 'INTEGER'],
  ['status', 'VARCHAR'],
  ['replay', 'BOOLEAN'],
  ['low', 'DOUBLE'],
  ['rate_divine', 'DOUBLE'],
  ['rate_exalted', 'DOUBLE'],
  ['exported_at', 'BIGINT'],
  ['file', 'VARCHAR'],
  ['offset', 'BIGINT'],
] as const;

/** Creates o_checks and the o_latest view (one row per id: the newest exportedAt, then the later file and offset, S11 R18). */
export const createOldChecks = async (db: GradingDb): Promise<void> => {
  const ddl = COLUMNS.map(([n, t]) => [`"${n}"`, t].join(' ')).join(', ');
  await db.run(`CREATE TABLE o_checks (${ddl})`);
  await db.run(
    `CREATE VIEW o_latest AS SELECT * FROM o_checks
     QUALIFY row_number() OVER (PARTITION BY id ORDER BY exported_at DESC, file DESC, "offset" DESC) = 1`,
  );
};

const cellsOf = (line: OldCheckLine): readonly DbCell[] => {
  const c = line.check;
  return [
    c.id,
    c.ts,
    c.league,
    c.category,
    c.key,
    c.item,
    c.purpose,
    c.listingId,
    c.note,
    c.httpStatus,
    c.status,
    c.replay,
    c.low,
    c.rates?.divine ?? null,
    c.rates?.exalted ?? null,
    line.exportedAt,
    line.file,
    line.offset,
  ];
};

/** Appends one batch of parsed stream lines into o_checks. */
export const loadOldChecks = async (
  db: GradingDb,
  lines: readonly OldCheckLine[],
): Promise<void> => {
  await db.appendRows(
    'o_checks',
    COLUMNS.map(([n]) => n),
    lines.map(cellsOf),
  );
};

// R19: only the run's league, an answered row (status 200 with an answer_status), never a replay.
const TAKES_PART = 'league = $1 AND http_status = 200 AND status IS NOT NULL AND NOT replay';

const CANDIDATE = `id, ts, category, key, item, listing_id AS "listingId", note, low,
  rate_divine AS "rateDivine", rate_exalted AS "rateExalted"`;

/** R19: the replay rows of the league among o_latest, counted and never graded. */
export const oldReplays = async (db: GradingDb, league: string): Promise<number> => {
  const rows = await db.all<{ n: number }>(
    'SELECT count(*) AS n FROM o_latest WHERE league = $1 AND replay',
    [league],
  );
  return rows[0]?.n ?? 0;
};

/** R20: per old item key the largest id with a note and a low; a check with no key is its own row. */
export const oldNoteCandidates = async (
  db: GradingDb,
  league: string,
): Promise<readonly OldCandidate[]> =>
  db.all<OldCandidate>(
    `SELECT ${CANDIDATE} FROM o_latest WHERE ${TAKES_PART} AND note IS NOT NULL AND low IS NOT NULL
     QUALIFY row_number() OVER (PARTITION BY coalesce(key, 'id:' || id) ORDER BY id DESC) = 1
     ORDER BY id`,
    [league],
  );

/** R21: per listing the latest harvest check (by ts, then id) and the latest priced snapshot of that listing at or before it. */
export const harvestCandidates = async (
  db: GradingDb,
  league: string,
): Promise<readonly HarvestCandidate[]> =>
  db.all<HarvestCandidate>(
    `WITH h AS (
       SELECT * FROM o_latest WHERE ${TAKES_PART} AND purpose = 'harvest' AND listing_id IS NOT NULL
       QUALIFY row_number() OVER (PARTITION BY listing_id ORDER BY ts DESC, id DESC) = 1)
     SELECT h.id, h.ts, h.category, h.key, h.item, h.listing_id AS "listingId", h.note, h.low,
       h.rate_divine AS "rateDivine", h.rate_exalted AS "rateExalted",
       s.ts AS "askTs", s.price_amount AS "askAmount", s.price_currency AS "askCurrency"
     FROM h LEFT JOIN s_listing_snapshots s
       ON s.listing_id = h.listing_id AND s.ts <= h.ts AND s.price_amount IS NOT NULL
     QUALIFY row_number() OVER (PARTITION BY h.id ORDER BY s.ts DESC NULLS LAST) = 1
     ORDER BY h.id`,
    [league],
  );

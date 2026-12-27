// Rule v2's vanish candidates: each graded PoE2 check, the archived search that answered it and the first later search of the same body.
import type { ReadConnection } from '../read-conn.ts';
import type { DbCell, GradingDb } from './open.ts';
import { gradedChecks, PRICE_UNDER_LOW_FROM, type CheckRow } from './pairs.ts';
import { loadTable, type SnapshotRead } from './snapshot-rows.ts';

/**
 * The page a check priced: the query its answer names and the strangers' asks as JSON `[id, chaos][]`, from the rules
 * version on that picks the price among them the asks its filter rejected too.
 */
export const CHECK_PAGES: SnapshotRead = {
  table: 'price_checks',
  reads: {
    id: 'Generated<number | null>',
    answer: 'string | null',
    rules_v: 'number | null',
    league: 'string | null',
  },
  columns: [
    { name: 'id', duck: 'BIGINT' },
    { name: 'query_id', duck: 'VARCHAR' },
    { name: 'query_body', duck: 'VARCHAR' },
    { name: 'asks', duck: 'VARCHAR' },
  ],
  select: `SELECT id, answer ->> '$.queryId' AS query_id, answer ->> '$.queryBody' AS query_body,
      (SELECT json_group_array(json_array(l.value ->> '$.id', l.value ->> '$.chaos'))
       FROM (SELECT value FROM json_each(answer, '$.listings')
             UNION ALL SELECT value FROM json_each(answer, '$.outliers')
             WHERE rules_v >= ${String(PRICE_UNDER_LOW_FROM)}) l) AS asks
    FROM price_checks WHERE league = ? AND answer IS NOT NULL ORDER BY id`,
} as const;

/** One archived search answer of the league. */
export type ArchivedSearch = {
  readonly queryId: string;
  readonly ts: number;
  readonly body: string;
  readonly ids: readonly string[];
  /** The answer holds its whole market: `total` known and no more than its ids. */
  readonly whole: boolean;
};

export type RepeatCandidate = {
  readonly check: CheckRow;
  readonly body: string | null;
  readonly asks: string | null;
  readonly pageTs: number | null;
  readonly page: string | null;
  readonly laterTs: number | null;
  readonly later: string | null;
  readonly laterWhole: boolean | null;
};

const SEARCH_COLUMNS = ['query_id', 'ts', 'body', 'ids', 'whole'] as const;

/** Creates s_check_pages from the snapshot copy and the empty a_searches the archive's searches go into. */
export const createRepeats = async (input: {
  readonly conn: ReadConnection;
  readonly db: GradingDb;
  readonly league: string;
}): Promise<void> => {
  await loadTable({ ...input, read: CHECK_PAGES, into: 's_check_pages' });
  await input.db.run(
    'CREATE TABLE a_searches (query_id VARCHAR, ts BIGINT, body VARCHAR, ids VARCHAR, whole BOOLEAN)',
  );
};

/** Appends one batch of archived searches; only a page sorted by price goes in. */
export const loadSearches = async (
  db: GradingDb,
  searches: readonly ArchivedSearch[],
): Promise<void> => {
  await db.appendRows(
    'a_searches',
    SEARCH_COLUMNS,
    searches.map((s): readonly DbCell[] => [
      s.queryId,
      s.ts,
      s.body,
      JSON.stringify(s.ids),
      s.whole,
    ]),
  );
};

// The windows pick rows by number: every check meets every search of its body there, so a page's text would fill the memory limit.
/** Every graded check: its own search is the newest of its query id and body at or before it, `later` the first of that body in the window. */
export const repeatCandidates = async (
  db: GradingDb,
  gap: { readonly minGapMs: number; readonly maxGapMs: number },
): Promise<readonly RepeatCandidate[]> => {
  const checks = await gradedChecks(db);
  const rows = await db.all<Omit<RepeatCandidate, 'check'> & { readonly id: number }>(
    `WITH own AS (
       SELECT c.id, s.ts, s.rowid AS place
       FROM s_price_checks c JOIN s_check_pages p ON p.id = c.id
       LEFT JOIN a_searches s ON s.query_id = p.query_id AND s.body = p.query_body AND s.ts <= c.ts
       QUALIFY row_number() OVER (PARTITION BY c.id ORDER BY s.ts DESC NULLS LAST, s.rowid) = 1),
     next AS (
       SELECT o.id, l.rowid AS place
       FROM own o JOIN s_check_pages p ON p.id = o.id
       JOIN a_searches l ON l.body = p.query_body AND l.ts BETWEEN o.ts + $1::BIGINT AND o.ts + $2::BIGINT
       QUALIFY row_number() OVER (PARTITION BY o.id ORDER BY l.ts, l.rowid) = 1)
     SELECT o.id, p.query_body AS body, p.asks, o.ts AS "pageTs", s.ids AS page, l.ts AS "laterTs",
       l.ids AS later, l.whole AS "laterWhole"
     FROM own o JOIN s_check_pages p ON p.id = o.id
     LEFT JOIN a_searches s ON s.rowid = o.place
     LEFT JOIN next n ON n.id = o.id LEFT JOIN a_searches l ON l.rowid = n.place
     ORDER BY o.id`,
    [gap.minGapMs, gap.maxGapMs],
  );
  const pages = new Map(rows.map(({ id, ...page }) => [id, page]));
  return checks.flatMap((check) => {
    const page = pages.get(check.id);
    return page === undefined ? [] : [{ check, ...page }];
  });
};

// The read-only guard (S11 R2): a statement is sent only when its first keyword, after comments and white space, is SELECT, SET, SHOW, BEGIN or ROLLBACK. The source guard (S36 R2): the database is the asked game's.
import type { Game } from '@exile-workbench/contracts';
import type { PgPort } from './port.ts';

const ALLOWED: readonly string[] = ['select', 'set', 'show', 'begin', 'rollback'] as const;

export type GuardVerdict = { readonly ok: true } | { readonly ok: false; readonly keyword: string };

/** The text after leading white space, `--` line comments and block comments. */
const afterComments = (sql: string): string => {
  let rest = sql;
  for (;;) {
    const trimmed = rest.trimStart();
    if (trimmed.startsWith('--')) {
      const lf = trimmed.indexOf('\n');
      rest = lf === -1 ? '' : trimmed.slice(lf + 1);
    } else if (trimmed.startsWith('/*')) {
      const end = trimmed.indexOf('*/');
      rest = end === -1 ? '' : trimmed.slice(end + 2);
    } else {
      return trimmed;
    }
  }
};

/** The first keyword in lower case, '' when the text holds none. */
export const firstKeyword = (sql: string): string => {
  const rest = afterComments(sql);
  let end = 0;
  while (end < rest.length && /[A-Za-z_]/u.test(rest.charAt(end))) {
    end += 1;
  }
  return rest.slice(0, end).toLowerCase();
};

/** R2: judged before sending, a refusal is exit 2. */
export const judgeStatement = (sql: string): GuardVerdict => {
  const keyword = firstKeyword(sql);
  return ALLOWED.includes(keyword) ? { ok: true } : { ok: false, keyword };
};

/** S36 R2: the two reads of the source guard, sent inside S11 R2's snapshot. */
export const SOURCE_QUERIES: { readonly database: string; readonly stamp: string } = Object.freeze({
  database: 'SELECT current_database() AS name',
  stamp: "SELECT value FROM meta WHERE key = 'game'",
});

type SourceRefusal = { readonly code: 'pg.wrong-game'; readonly detail: string };

const POE2_SUFFIX = '_poe2';

const wrongGame = (detail: string): SourceRefusal => ({ code: 'pg.wrong-game', detail });

/** Before any connect: S11 R1's `_poe2` rule for PoE2, its mirror for PoE1 (S36 R2). Null when the name passes. */
export const databaseNameRefusal = (game: Game, database: string): string | null => {
  if (game === 'poe2') {
    return database.endsWith(POE2_SUFFIX)
      ? null
      : `--pg-database ${database} is not a PoE2 archive (it must end in _poe2)`;
  }
  return database.endsWith(POE2_SUFFIX)
    ? `pg.wrong-game: --pg-database ${database} is a PoE2 archive, not a PoE1 one`
    : null;
};

/**
 * S36 R2: inside the snapshot, before the first page, a PoE1 run reads the database's own name and its meta game
 * stamp. A name ending in `_poe2`, no name at all, or a stamp present and not `poe1` refuses; a PoE1 database leaves
 * the stamp absent. A PoE2 run sends nothing here: its statements stay S11's.
 */
export const checkSource = async (
  game: Game,
  select: PgPort['select'],
): Promise<SourceRefusal | null> => {
  if (game === 'poe2') {
    return null;
  }
  const [named] = await select(SOURCE_QUERIES.database);
  const name = named?.['name'];
  if (typeof name !== 'string') {
    return wrongGame('current_database() answered no name');
  }
  if (name.endsWith(POE2_SUFFIX)) {
    return wrongGame(`database ${name} is a PoE2 archive, not a PoE1 one`);
  }
  const stamps = await select(SOURCE_QUERIES.stamp);
  if (stamps.length === 0) {
    return null;
  }
  const stamp = stamps[0]?.['value'];
  return stamp === 'poe1'
    ? null
    : wrongGame(`database ${name} is stamped for game ${JSON.stringify(stamp ?? null)}, not poe1`);
};

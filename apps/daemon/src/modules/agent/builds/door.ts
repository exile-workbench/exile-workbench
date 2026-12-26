// GET /v1/agent/builds and /v1/agent/builds/summary (S35 R13-R15): read the strict query, then one store read of the game's
// archive for `leagueOf(game)`. No grant, no request: the doors read the exported archive only (D-S35-3).
import { z } from 'zod';
import {
  GameSchema,
  LeagueIdSchema,
  type AgentBuildsAnswer,
  type AgentBuildsQuery,
  type AgentBuildsRow,
  type AgentBuildsRun,
  type AgentBuildsSummaryAnswer,
  type Game,
  type LeagueId,
  type Result,
} from '@exile-workbench/contracts';
import { AgentBuildsQuerySchema } from '@exile-workbench/contracts';
import type { BuildListRow, BuildRun, BuildsStore } from '@exile-workbench/store';
import {
  AGENT_PREFIX,
  readAgentQuery,
  scrubCut,
  toAgentAnswer,
  type AgentAnswer,
  type StrictRead,
} from '@exile-workbench/trade';

/** The builds peer's store of a game (undefined: its file did not open) and the game's configured league. */
export type BuildsDoorDeps = {
  readonly buildsFor: (game: Game) => Pick<BuildsStore, 'list' | 'summary'> | undefined;
  readonly leagueOf: (game: Game) => LeagueId | null;
};

export type BuildsDoorReply<A> =
  { readonly ok: true; readonly answer: A } | { readonly ok: false; readonly answer: AgentAnswer };

const badRequest = (reason: string): StrictRead<never> => ({
  ok: false,
  failure: { kind: 'bad-request', text: `${AGENT_PREFIX.builds}${reason}` },
});

const paramsOf = (rawQuery: string): URLSearchParams =>
  new URLSearchParams(rawQuery.startsWith('?') ? rawQuery.slice(1) : rawQuery);

// R13: `game` is required here, so its absence is refused before anything reads it as PoE1.
const GAME_REQUIRED = 'game is required: poe1 or poe2';

/** The list door's query: `game` present, then the contract's strict schema (its range texts are the fixture's). */
const readBuildsQuery = (rawQuery: string): StrictRead<AgentBuildsQuery> =>
  paramsOf(rawQuery).has('game')
    ? readAgentQuery(rawQuery, AgentBuildsQuerySchema, 'builds')
    : badRequest(GAME_REQUIRED);

const SummaryQuerySchema: z.ZodType<{ readonly game: Game }> = z.strictObject({
  game: GameSchema,
});

/** The summary door's query: `game` alone, required. */
const readBuildsSummaryQuery = (rawQuery: string): StrictRead<{ readonly game: Game }> =>
  paramsOf(rawQuery).has('game')
    ? readAgentQuery(rawQuery, SummaryQuerySchema, 'builds')
    : badRequest(GAME_REQUIRED);

const iso = (ms: number): string => new Date(ms).toISOString();

const unavailable = (text: string): Result<never, AgentAnswer> => ({
  ok: false,
  error: toAgentAnswer({ kind: 'unavailable', text }),
});

type Opened = {
  readonly league: LeagueId;
  readonly store: Pick<BuildsStore, 'list' | 'summary'>;
};

// R15: a closed store is 503 naming the game in the builds fixture's words (`errors.noArchive`), an unset league 503 naming it.
const openedOf = (deps: BuildsDoorDeps, game: Game): Result<Opened, AgentAnswer> => {
  const store = deps.buildsFor(game);
  if (store === undefined) {
    return unavailable(`the ${game} archive is unavailable: not opened`);
  }
  const league = deps.leagueOf(game);
  return league === null
    ? unavailable(`no ${game} league configured`)
    : { ok: true, value: { league, store } };
};

// A store error is a 500, never an empty list (the fixture's comment); AgentFailure has no 500 kind.
const readFailed = (game: Game, detail: string): { ok: false; answer: AgentAnswer } => ({
  ok: false,
  answer: {
    status: 500,
    headers: {},
    body: { ok: false, error: scrubCut(`the ${game} archive read failed: ${detail}`, []) },
  },
});

const rowOf = (row: BuildListRow, q: AgentBuildsQuery): AgentBuildsRow => ({
  account: row.account,
  name: row.name,
  class: row.class,
  mainSkill: row.mainSkill,
  level: row.level,
  asOf: iso(row.firstSeenAt),
  lastSeen: iso(row.lastSeenAt),
  snapshotId: row.lastRunId,
  ...(q.includePob ? { pob: row.pob } : {}),
});

/** R13: the characters of `leagueOf(game)`, each at its newest row, the page the query asks. */
export const listBuilds = (
  deps: BuildsDoorDeps,
  rawQuery: string,
): BuildsDoorReply<AgentBuildsAnswer> => {
  const query = readBuildsQuery(rawQuery);
  if (!query.ok) {
    return { ok: false, answer: toAgentAnswer(query.failure) };
  }
  const q = query.value;
  const opened = openedOf(deps, q.game);
  if (!opened.ok) {
    return { ok: false, answer: opened.error };
  }
  // `game` rides along unread: the store reads one league.
  const listed = opened.value.store.list({ ...q, league: opened.value.league });
  if (!listed.ok) {
    return readFailed(q.game, listed.error.detail);
  }
  return {
    ok: true,
    answer: {
      ok: true,
      game: q.game,
      league: opened.value.league,
      total: listed.value.total,
      offset: q.offset,
      limit: q.limit,
      includePob: q.includePob,
      rows: listed.value.rows.map((row) => rowOf(row, q)),
    },
  };
};

// R14: a run of another league names it (`league`), the asked league's runs do not.
const runOf = (run: BuildRun | null, league: LeagueId): AgentBuildsRun | null => {
  if (run === null) {
    return null;
  }
  const head = {
    id: run.id,
    version: run.version,
    startedAt: iso(run.startedAt),
    endedAt: run.endedAt === null ? null : iso(run.endedAt),
    ok: run.ok,
  };
  return run.league === league ? head : { ...head, league: LeagueIdSchema.parse(run.league) };
};

/** R14, R15: the league's newest ok run and its counts, the newest run in any state, else any league's newest. */
export const summariseBuilds = (
  deps: BuildsDoorDeps,
  rawQuery: string,
): BuildsDoorReply<AgentBuildsSummaryAnswer> => {
  const query = readBuildsSummaryQuery(rawQuery);
  if (!query.ok) {
    return { ok: false, answer: toAgentAnswer(query.failure) };
  }
  const { game } = query.value;
  const opened = openedOf(deps, game);
  if (!opened.ok) {
    return { ok: false, answer: opened.error };
  }
  const { league, store } = opened.value;
  const summary = store.summary(league);
  if (!summary.ok) {
    return readFailed(game, summary.error.detail);
  }
  const s = summary.value;
  const counted = (rows: typeof s.classes) =>
    rows.map((row) => ({ name: row.name, characters: row.count }));
  return {
    ok: true,
    answer: {
      ok: true,
      game,
      league,
      snapshot: runOf(s.snapshot, league),
      latestRun: runOf(s.latestRun, league),
      characters: s.characters,
      classes: counted(s.classes),
      skills: counted(s.skills),
    },
  };
};

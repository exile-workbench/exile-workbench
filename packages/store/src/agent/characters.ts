// The agent_characters statements (S35 R2, R9): append-only, one INSERT per call, and the read of the newest
// row that fetched a half inside the window, on the read connection, answering Err(store.read) on any failure (S5 R14).
import type Database from 'better-sqlite3';
import type { CompiledQuery } from 'kysely';
import { z } from 'zod';
import { GameSchema } from '@exile-workbench/contracts';
import { agentDb, attempt, insertOp, type AgentStoreDeps } from './searches.ts';
import type {
  AgentCharacterDraft,
  AgentCharacterHalf,
  AgentCharacterRow,
  AgentCharactersStore,
} from './types.ts';

const insertQuery = (row: AgentCharacterDraft): CompiledQuery =>
  agentDb()
    .insertInto('agent_characters')
    .values({
      ts: row.ts,
      game: row.game,
      account: row.account,
      name: row.name,
      status: row.status,
      list: row.list,
      items: row.items,
      passives: row.passives,
      body: row.body,
      fetched_at: row.fetchedAt,
      replay_of: row.replayOf,
      refusal: row.refusal,
    })
    .compile();

type FreshKey = Parameters<AgentCharactersStore['freshOf']>[0];

// A list call has no name: `IS NULL` then, never `= NULL`.
const freshQuery = (key: FreshKey): CompiledQuery =>
  agentDb()
    .selectFrom('agent_characters')
    .selectAll()
    .where('game', '=', key.game)
    .where('account', '=', key.account)
    .where('name', key.name === null ? 'is' : '=', key.name)
    .where('ts', '>=', key.sinceTs)
    .where(key.half satisfies AgentCharacterHalf, 'is not', null)
    .orderBy('ts', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .compile();

const RowsSchema = z.array(
  z.object({
    id: z.number(),
    ts: z.number(),
    game: GameSchema,
    account: z.string(),
    name: z.string().nullable(),
    status: z.number(),
    list: z.string().nullable(),
    items: z.string().nullable(),
    passives: z.string().nullable(),
    body: z.string().nullable(),
    fetched_at: z.number().nullable(),
    replay_of: z.number().nullable(),
    refusal: z.string().nullable(),
  }),
);

const freshOf = (db: Database.Database, key: FreshKey): AgentCharacterRow | null => {
  const query = freshQuery(key);
  const row = RowsSchema.parse(db.prepare(query.sql).all(...query.parameters))[0];
  return row === undefined
    ? null
    : {
        id: row.id,
        ts: row.ts,
        game: row.game,
        account: row.account,
        name: row.name,
        status: row.status,
        list: row.list,
        items: row.items,
        passives: row.passives,
        body: row.body,
        fetchedAt: row.fetched_at,
        replayOf: row.replay_of,
        refusal: row.refusal,
      };
};

export const createAgentCharactersStore = ({
  writer,
  readDb,
  timed,
}: AgentStoreDeps): AgentCharactersStore => ({
  insert: async (row) => {
    const op = insertOp('agent_characters', insertQuery(row), {
      game: row.game,
      status: row.status,
      replayOf: row.replayOf,
    });
    const result = await writer.submit(op);
    return result.ok ? { ok: true, value: op.result() } : result;
  },
  freshOf: (key) => timed('agent.characters.freshOf', () => attempt(() => freshOf(readDb, key))),
});

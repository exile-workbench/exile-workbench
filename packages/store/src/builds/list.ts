// R13's list over one league: each (account, name) once at its newest row (newest last_seen_at, then id), every filter on that
// row, ordered by level descending (null last), name, account, id, so a page never repeats or loses a row of equal keys.
import type Database from 'better-sqlite3';
import { sql, type CompiledQuery, type RawBuilder } from 'kysely';
import { z } from 'zod';
import { allOf, buildsDb } from './sql.ts';
import type { BuildList, BuildListQuery, BuildListRow } from './types.ts';

// Each case-insensitive filter compares with NOCASE (ASCII folding, as SQLite's lower() does).
const filtersOf = (q: BuildListQuery): RawBuilder<unknown>[] => {
  const where: RawBuilder<unknown>[] = [];
  if (q.account !== undefined) {
    where.push(sql`n.account = ${q.account}`);
  }
  if (q.name !== undefined) {
    where.push(sql`n.name = ${q.name}`);
  }
  if (q.class !== undefined) {
    where.push(sql`n.class = ${q.class} COLLATE NOCASE`);
  }
  if (q.skill !== undefined) {
    where.push(sql`n.main_skill = ${q.skill} COLLATE NOCASE`);
  }
  if (q.uses !== undefined) {
    where.push(
      sql`EXISTS (SELECT 1 FROM json_each(n.payload, '$.skills') AS s, json_each(s.value, '$.allGems') AS g WHERE g.value ->> '$.name' = ${q.uses} COLLATE NOCASE)`,
    );
  }
  if (q.minLevel !== undefined) {
    where.push(sql`n.level >= ${q.minLevel}`);
  }
  if (q.maxLevel !== undefined) {
    where.push(sql`n.level <= ${q.maxLevel}`);
  }
  return where;
};

// The window partitions one league's rows by character over the (league, account, name, last_seen_at) index.
const newestOf = (league: string): RawBuilder<unknown> =>
  sql`SELECT c.*, ROW_NUMBER() OVER (PARTITION BY c.account, c.name ORDER BY c.last_seen_at DESC, c.id DESC) AS rn FROM build_characters AS c WHERE c.league = ${league}`;

const matchesOf = (q: BuildListQuery): RawBuilder<unknown> =>
  sql.join([sql`n.rn = 1`, ...filtersOf(q)], sql` AND `);

export const listPageQuery = (q: BuildListQuery): CompiledQuery => {
  const pob = q.includePob ? sql`n.payload ->> '$.pathOfBuildingExport'` : sql`NULL`;
  return sql`SELECT n.account, n.name, n.class, n.main_skill, n.level, n.first_seen_at, n.last_seen_at, n.last_run_id, ${pob} AS pob FROM (${newestOf(q.league)}) AS n WHERE ${matchesOf(q)} ORDER BY n.level DESC, n.name, n.account, n.id LIMIT ${q.limit} OFFSET ${q.offset}`.compile(
    buildsDb(),
  );
};

export const listTotalQuery = (q: BuildListQuery): CompiledQuery =>
  sql`SELECT count(*) AS total FROM (${newestOf(q.league)}) AS n WHERE ${matchesOf(q)}`.compile(
    buildsDb(),
  );

const RowsSchema = z.array(
  z.object({
    account: z.string(),
    name: z.string(),
    class: z.string().nullable(),
    main_skill: z.string().nullable(),
    level: z.number().nullable(),
    first_seen_at: z.number(),
    last_seen_at: z.number(),
    last_run_id: z.number(),
    pob: z.string().nullable(),
  }),
);

const TotalSchema = z.tuple([z.object({ total: z.number() })]);

export const listOf = (db: Database.Database, q: BuildListQuery): BuildList => {
  const [{ total }] = TotalSchema.parse(allOf(db, listTotalQuery(q)));
  const rows = RowsSchema.parse(allOf(db, listPageQuery(q))).map((row): BuildListRow => ({
    account: row.account,
    name: row.name,
    class: row.class,
    mainSkill: row.main_skill,
    level: row.level,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    lastRunId: row.last_run_id,
    pob: row.pob,
  }));
  return { total, rows };
};

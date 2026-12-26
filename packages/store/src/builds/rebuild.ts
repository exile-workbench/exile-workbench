// S35 R12: the exported build streams as the three tables' rows. S11 writes one `{ v: 1, table, exportedAt, row }` line per old
// row with the old column names (int8 a number, a string past 2^53); per key the newest exportedAt wins, then the later file
// and line (S11 R18). A line that is not JSON, not v 1, of another table or whose row fails its schema is `skipped`.
import { isUtf8 } from 'node:buffer';
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import { dayOf } from '../archive/day-file.ts';
import type { ArchiveFs } from '../archive/port.ts';
import type { BuildCharacter, BuildRun, BuildSighting } from './types.ts';

export const BUILD_STREAMS = {
  runs: 'export-pg/build_snapshots',
  characters: 'export-pg/build_characters',
  sightings: 'export-pg/build_sightings',
} as const;

export type BuildLines = {
  readonly runs: readonly BuildRun[];
  readonly characters: readonly BuildCharacter[];
  readonly sightings: readonly BuildSighting[];
  readonly skipped: number;
};

export type BuildLinesDeps = {
  readonly fs: ArchiveFs;
  readonly yieldMacrotask: () => Promise<void>;
};

const LF = 0x0a;
const CHUNK_BYTES = 1_048_576;

const LineSchema = z.looseObject({
  v: z.literal(1),
  table: z.string(),
  exportedAt: z.number(),
  row: z.unknown(),
});

// An old bigint past 2^53 arrives as a string and is refused: no build id or stamp is that large.
const id = z.number().int().min(0);
const ms = z.number().int();

const RunSchema = z.looseObject({
  id,
  league: z.string(),
  version: z.string(),
  started_at: ms,
  ended_at: ms.nullable(),
  ok: z.boolean().nullable(),
  error: z.string().nullable(),
  characters: z.number().int().nullable(),
});

const CharacterSchema = z.looseObject({
  id,
  league: z.string(),
  account: z.string(),
  name: z.string(),
  class: z.string().nullable(),
  main_skill: z.string().nullable(),
  level: z.number().int().nullable(),
  item_set_hash: z.string(),
  payload: z.string(),
  first_seen_at: ms,
  last_seen_at: ms,
  last_snapshot_id: id,
});

const SightingSchema = z.looseObject({ snapshot_id: id, character_id: id, seen_at: ms });

/** Code-unit order, independent of the machine locale. */
const compareOrdinal = (a: string, b: string): number => {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
};

const linesOf = async (deps: BuildLinesDeps, file: string): Promise<(string | null)[]> => {
  const { size } = await deps.fs.stat(file);
  const parts: Uint8Array[] = [];
  for (let offset = 0; offset < size;) {
    const range = await deps.fs.readRange(file, offset, CHUNK_BYTES);
    if (range.length === 0) {
      break;
    }
    parts.push(range);
    offset += range.length;
    await deps.yieldMacrotask();
  }
  const bytes = Buffer.concat(parts);
  const lines: (string | null)[] = [];
  for (let start = 0; start < bytes.length;) {
    const lf = bytes.indexOf(LF, start);
    const end = lf === -1 ? bytes.length : lf;
    const slice = bytes.subarray(start, end);
    lines.push(isUtf8(slice) ? slice.toString('utf8') : null);
    start = end + 1;
  }
  return lines;
};

type Scan<T> = { readonly rows: readonly T[]; readonly skipped: number };

type Read<T> = { readonly schema: z.ZodType<T>; readonly keyOf: (row: T) => string };

type LineOf<T> =
  | { readonly kind: 'blank' }
  | { readonly kind: 'bad' }
  | { readonly kind: 'row'; readonly at: number; readonly row: T };

/** One line's row and stamp, `blank` for an empty line, `bad` for a line it cannot map. */
const rowOfLine = <T>(text: string | null, table: string, read: Read<T>): LineOf<T> => {
  if (text?.trim() === '') {
    return { kind: 'blank' };
  }
  const line = text === null ? null : parseJson(text, LineSchema, 'BuildLine');
  if (line?.ok !== true || line.value.table !== table) {
    return { kind: 'bad' };
  }
  const row = read.schema.safeParse(line.value.row);
  return row.success ? { kind: 'row', at: line.value.exportedAt, row: row.data } : { kind: 'bad' };
};

/** Every row of one stream, newest line per key, in key order of first sight. */
const scan = async <T>(deps: BuildLinesDeps, stream: string, read: Read<T>): Promise<Scan<T>> => {
  const table = stream.slice('export-pg/'.length);
  const names = (await deps.fs.list(stream))
    .filter((name) => dayOf(name) !== null)
    .sort(compareOrdinal);
  const byKey = new Map<string, { readonly at: number; readonly row: T }>();
  let skipped = 0;
  for (const name of names) {
    for (const text of await linesOf(deps, `${stream}/${name}`)) {
      const found = rowOfLine(text, table, read);
      if (found.kind === 'blank') {
        continue;
      }
      if (found.kind === 'bad') {
        skipped += 1;
        continue;
      }
      const key = read.keyOf(found.row);
      const held = byKey.get(key);
      // A later line of an equal exportedAt wins: files and lines are read in order.
      if (held === undefined || found.at >= held.at) {
        byKey.set(key, { at: found.at, row: found.row });
      }
    }
  }
  return { rows: [...byKey.values()].map((held) => held.row), skipped };
};

/** R12: the three streams as table rows by old id (`snapshot_id` -> `run_id`, `source` `export-pg`). */
export const readBuildLines = async (deps: BuildLinesDeps): Promise<BuildLines> => {
  const runs = await scan(deps, BUILD_STREAMS.runs, {
    schema: RunSchema,
    keyOf: (r) => String(r.id),
  });
  const characters = await scan(deps, BUILD_STREAMS.characters, {
    schema: CharacterSchema,
    keyOf: (c) => String(c.id),
  });
  const sightings = await scan(deps, BUILD_STREAMS.sightings, {
    schema: SightingSchema,
    keyOf: (s) => JSON.stringify([s.snapshot_id, s.character_id]),
  });
  return {
    runs: runs.rows.map((r) => ({
      id: r.id,
      league: r.league,
      version: r.version,
      startedAt: r.started_at,
      endedAt: r.ended_at,
      ok: r.ok,
      error: r.error,
      characters: r.characters,
      source: 'export-pg',
    })),
    characters: characters.rows.map((c) => ({
      id: c.id,
      league: c.league,
      account: c.account,
      name: c.name,
      class: c.class,
      mainSkill: c.main_skill,
      level: c.level,
      itemSetHash: c.item_set_hash,
      payload: c.payload,
      firstSeenAt: c.first_seen_at,
      lastSeenAt: c.last_seen_at,
      lastRunId: c.last_snapshot_id,
    })),
    sightings: sightings.rows.map((s) => ({
      runId: s.snapshot_id,
      characterId: s.character_id,
      seenAt: s.seen_at,
    })),
    skipped: runs.skipped + characters.skipped + sightings.skipped,
  };
};

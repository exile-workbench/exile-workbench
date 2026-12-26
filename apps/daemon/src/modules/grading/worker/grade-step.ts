// Step 4 of the grading run (S18 R15-R22, R31, S30 R9): loads the snapshot rows, the old checks' stream and the archived searches into DuckDB, picks each source's candidates and makes their pairs, arm by arm.
import { z } from 'zod';
import {
  parseJson,
  Trade2SearchAnswerSchema,
  type Game,
  type Trade2SearchAnswer,
} from '@exile-workbench/contracts';
import {
  armOf,
  harvestPairs,
  ledgerPairs,
  notePairs,
  oldNotePairs,
  parseOldCheck,
  repeatPairs,
  rulesVersionOf,
  vanishPairs,
  type Pair,
  type SourcePairs,
  type TruthRule,
} from '@exile-workbench/pricing';
import {
  createOldChecks,
  createRepeats,
  harvestCandidates,
  ledgerCandidates,
  loadOldChecks,
  loadSearches,
  loadSnapshotRows,
  noteCandidates,
  oldNoteCandidates,
  oldReplays,
  repeatCandidates,
  scanVanishCandidates,
  streamLines,
  vanishCandidates,
  windowCounts,
  type ArchivedSearch,
  type ArchiveFs,
  type GradingDb,
  type OldCheckLine,
  type ReadConnection,
  type StreamLine,
} from '@exile-workbench/store/duckdb';
import type { StoreClocks } from '@exile-workbench/store';

/** S11's export stream of the old pricer's checks (S11 R6). */
export const OLD_STREAM = 'export-pg/agent_price_items';

/** The archive's PoE2 search answers (S5 R8). */
export const SEARCH_STREAM = 'trade2-search';

/** The members of a TradeArchiveRecord the repeats read. */
const SearchLineSchema = z.object({
  v: z.literal(1),
  ts: z.number(),
  league: z.string().nullable(),
  status: z.number().nullable(),
  requestBody: z.string().nullable(),
  body: z.string().nullable(),
});

/** R31 reads a page's order as its prices' order, so only this sort takes part. */
const ByPriceSchema = z.object({ sort: z.object({ price: z.literal('asc') }) });

const EnvelopeSchema = z.object({
  v: z.literal(1),
  table: z.literal('agent_price_items'),
  exportedAt: z.number(),
  row: z.unknown(),
});

export type GradeStepInput = {
  readonly game: Game;
  readonly db: GradingDb;
  readonly conn: ReadConnection;
  readonly league: string;
  readonly rule: TruthRule;
  readonly archiveRoot: string;
  readonly fs: ArchiveFs;
  readonly clocks: StoreClocks;
  readonly yieldMacrotask: () => Promise<void>;
};

export type GradeStepOutput = {
  readonly sources: readonly SourcePairs[];
  readonly window: Awaited<ReturnType<typeof windowCounts>>;
  readonly absentTables: readonly string[];
  readonly stale: number;
};

type Made = { readonly pairs: readonly Pair[]; readonly counts: Readonly<Record<string, number>> };

/**
 * One SourcePairs per arm the source's pairs name. The source's counts mostly name no check, so no arm:
 * they sit on `countsArm` (D-S18-X3), which is always listed, with or without pairs.
 */
const byArm = <P extends { readonly arm: string }>(
  source: string,
  made: { readonly pairs: readonly P[]; readonly counts: Readonly<Record<string, number>> },
  countsArm: string,
): readonly (Pick<SourcePairs, 'arm' | 'source' | 'counts'> & {
  readonly pairs: readonly P[];
})[] => {
  const arms = new Set([countsArm, ...made.pairs.map((p) => p.arm)]);
  return [...arms].map((arm) => ({
    arm,
    source,
    pairs: made.pairs.filter((p) => p.arm === arm),
    counts: arm === countsArm ? made.counts : {},
  }));
};

/** One stream line's old check, null for a line whose envelope or row does not parse. */
const oldLineOf = (line: StreamLine): readonly OldCheckLine[] | null => {
  const envelope = parseJson(line.text, EnvelopeSchema, 'ExportPgLine');
  const check = envelope.ok ? parseOldCheck(envelope.value.row) : null;
  return !envelope.ok || check === null
    ? null
    : [{ check, exportedAt: envelope.value.exportedAt, file: line.file, offset: line.offset }];
};

type StreamRead = { readonly unparsed: number; readonly stale: number };

const NOT_READ: StreamRead = { unparsed: 0, stale: 0 } as const;

/** A stream read once, each batch parsed and appended as it arrives; `parse` answers null for a line that does not parse, counted unparsed. */
const loadStream = async <T>(
  input: GradeStepInput,
  stream: string,
  as: {
    readonly parse: (line: StreamLine) => readonly T[] | null;
    readonly load: (db: GradingDb, rows: readonly T[]) => Promise<void>;
  },
): Promise<StreamRead> => {
  let unparsed = 0;
  const known = await input.fs.list(stream);
  if (known.length === 0) {
    return NOT_READ;
  }
  const { stale } = await streamLines({
    db: input.db,
    archiveRoot: input.archiveRoot,
    stream,
    fs: input.fs,
    clocks: input.clocks,
    yieldMacrotask: input.yieldMacrotask,
    onLines: async (lines) => {
      const parsed = lines.map(as.parse);
      unparsed += parsed.filter((rows) => rows === null).length;
      const batch = parsed.flatMap((rows) => rows ?? []);
      if (batch.length > 0) {
        await as.load(input.db, batch);
      }
    },
  });
  return { unparsed, stale };
};

/** As S12b R13's complete search: `total` known and every ask of it on the page. */
const holdsMarket = ({ result, total }: Trade2SearchAnswer): boolean =>
  total !== null && total <= result.length;

/** One archived line's search: none for another league, a refused search or a page not sorted by price, null when it does not parse. */
const searchOf =
  (league: string) =>
  (line: StreamLine): readonly ArchivedSearch[] | null => {
    const record = parseJson(line.text, SearchLineSchema, 'TradeArchiveRecord');
    if (!record.ok) {
      return null;
    }
    const { requestBody: body, ...answer } = record.value;
    if (answer.league !== league || answer.status !== 200 || body === null) {
      return [];
    }
    if (!parseJson(body, ByPriceSchema, 'Trade2SearchBody').ok) {
      return [];
    }
    const page = parseJson(answer.body ?? '', Trade2SearchAnswerSchema, 'Trade2SearchAnswer');
    if (!page.ok) {
      return null;
    }
    const { id, result } = page.value;
    return id === undefined
      ? []
      : [
          {
            queryId: id,
            ts: answer.ts,
            body,
            ids: result,
            whole: holdsMarket(page.value),
          },
        ];
  };

/** S30 R9: PoE1's vanish truth reads scan_vanishes beside market_vanishes, PoE2's as S18 wrote it. */
const vanishSource = async (db: GradingDb, game: Game): Promise<Made> =>
  game === 'poe2'
    ? vanishPairs(await vanishCandidates(db))
    : vanishPairs(await vanishCandidates(db, game), await scanVanishCandidates(db));

/** R34: every truth pair names the rule that made it, as `repeatPairs` does its own. */
const ruled = (made: SourcePairs, rule: string): SourcePairs =>
  'pages' in made ? made : { ...made, pairs: made.pairs.map((p) => ({ ...p, rule })) };

export const gradeStep = async (input: GradeStepInput): Promise<GradeStepOutput> => {
  const { db, league, rule, game } = input;
  const { absentTables } = await loadSnapshotRows({ conn: input.conn, db, league, game });
  await createOldChecks(db);
  const stream = await loadStream(input, OLD_STREAM, { parse: oldLineOf, load: loadOldChecks });
  const { repeats } = rule;
  let searches = NOT_READ;
  if (repeats !== undefined) {
    await createRepeats({ conn: input.conn, db, league });
    searches = await loadStream(input, SEARCH_STREAM, {
      parse: searchOf(league),
      load: loadSearches,
    });
  }
  const newArm = armOf(rulesVersionOf(game));
  const oldNoteSource = async (): Promise<readonly SourcePairs[]> => {
    const oldNote = oldNotePairs(await oldNoteCandidates(db, league));
    const counts = {
      ...oldNote.counts,
      replays: await oldReplays(db, league),
      unparsed: stream.unparsed,
    };
    return byArm('old-note', { pairs: oldNote.pairs, counts }, armOf('old'));
  };
  const vanish = async (): Promise<readonly SourcePairs[]> => {
    if (repeats === undefined) {
      return byArm('vanish', await vanishSource(db, game), newArm);
    }
    const made = repeatPairs(await repeatCandidates(db, repeats), rule);
    const counts = { ...made.counts, unparsed: searches.unparsed };
    return byArm('vanish', { pairs: made.pairs, counts }, newArm).map(({ pairs, ...head }) => ({
      ...head,
      pages: pairs,
      shuffle: repeats.shuffle,
    }));
  };
  const makers: Readonly<
    Record<TruthRule['sources'][number], () => Promise<readonly SourcePairs[]>>
  > = {
    vanish,
    ledger: async () => byArm('ledger', ledgerPairs(await ledgerCandidates(db, game)), newArm),
    note: async () => byArm('note', notePairs(await noteCandidates(db, game), game), newArm),
    'old-note': oldNoteSource,
    harvest: async () =>
      byArm('harvest', harvestPairs(await harvestCandidates(db, league), rule), armOf('old')),
  };
  // D-S18-8: only the sources the rule file names are graded.
  const sources: SourcePairs[] = [];
  for (const name of rule.sources) {
    sources.push(...(await makers[name]()).map((made) => ruled(made, rule.id)));
  }
  return {
    sources,
    window: await windowCounts(db),
    absentTables,
    stale: stream.stale + searches.stale,
  };
};

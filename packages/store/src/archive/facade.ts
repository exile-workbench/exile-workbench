// The archive facade (S5 R8, R11, R20, R21): a trade record's line first, then its listing op from the resolved ref, answer lines, reads, the writable check.
import type { Result } from '@exile-workbench/contracts';
import type { StoreClocks } from '../deps.ts';
import type { IngestOp } from '../trade/ingest.ts';
import type { Writer } from '../writer/writer.ts';
import type { Appender, AppendResult } from './appender.ts';
import type { ArchiveReader } from './reader.ts';
import type { ArchiveAnswer, ArchiveReadError, ArchiveRef, TradeArchiveRecord } from './types.ts';

export type ArchiveDeps = {
  readonly appender: Appender;
  readonly reader: ArchiveReader;
  readonly writer: Writer;
  readonly ingest: IngestOp;
  readonly clocks: StoreClocks;
  /** R21's check (Task 16), attached by the store's assembly. Absent: the writer's state answers. */
  readonly writable?: (signal: AbortSignal) => Promise<boolean>;
};

export type Archive = {
  readonly append: (record: TradeArchiveRecord, signal: AbortSignal) => Promise<AppendResult>;
  readonly appendAnswer: (
    stream: string,
    answer: ArchiveAnswer,
    signal: AbortSignal,
  ) => Promise<AppendResult>;
  /** S34 R8: one JSON line on a stream no listing op reads (the agent doors' `agent/<door>` streams). */
  readonly appendLine: (stream: string, line: object, signal: AbortSignal) => Promise<AppendResult>;
  readonly read: (ref: ArchiveRef) => Promise<Result<string, ArchiveReadError>>;
  readonly writable: (signal: AbortSignal) => Promise<boolean>;
};

// data: one stream per S3 record kind and game. `trade-data` is S3's fifth kind, the spec's stream list omits it.
// S22 R7: PoE1's streams are the trade2 names with prefix `trade-`, so no PoE1 record reaches a PoE2 stream.
const STREAM_OF = {
  poe2: {
    search: 'trade2-search',
    fetch: 'trade2-fetch',
    exchange: 'trade2-exchange',
    leagues: 'trade2-leagues',
    'trade-data': 'trade2-data',
    history: 'trade2-history',
    // S16 R24: the session's /my-account page read.
    account: 'trade2-account',
    stash: 'trade2-stash',
    // S35 R2: PoE1 only; PoE2's characters go through the OAuth transport, never this client.
    'character-list': 'trade2-character-list',
    'character-items': 'trade2-character-items',
    'character-passives': 'trade2-character-passives',
  },
  poe1: {
    search: 'trade-search',
    fetch: 'trade-fetch',
    exchange: 'trade-exchange',
    leagues: 'trade-leagues',
    'trade-data': 'trade-data',
    history: 'trade-history',
    account: 'trade-account',
    stash: 'trade-stash',
    // S35 R2: the character window.
    'character-list': 'trade-character-list',
    'character-items': 'trade-character-items',
    'character-passives': 'trade-character-passives',
  },
} as const satisfies Readonly<
  Record<TradeArchiveRecord['game'], Readonly<Record<TradeArchiveRecord['kind'], string>>>
>;

export const createArchive = (deps: ArchiveDeps): Archive => ({
  append: async (record, signal) => {
    const appended = await deps.appender.append(
      STREAM_OF[record.game][record.kind],
      JSON.stringify(record),
      signal,
    );
    // R8: the row's pointer comes only from the resolved ref. The op's outcome is the writer's.
    const ops = appended.ok ? deps.ingest(record, appended.value) : [];
    for (const op of ops) {
      // submit answers a Result and never rejects: the catch only satisfies the promise rule.
      deps.writer.submit(op).catch(() => undefined);
    }
    return appended;
  },
  appendAnswer: async (stream, answer, signal) =>
    deps.appender.append(stream, JSON.stringify(answer), signal),
  appendLine: async (stream, line, signal) =>
    deps.appender.append(stream, JSON.stringify(line), signal),
  read: async (ref) => deps.reader.read(ref),
  writable: async (signal) =>
    deps.writable === undefined ? deps.writer.state().writable : deps.writable(signal),
});

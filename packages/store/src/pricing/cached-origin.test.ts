// @layer unit. S21 R7: a cache hit names its row's origin, the held op's origin for a memory hit and the column for a disk hit.
import { describe, expect, it } from 'vitest';
import { itemHash, LeagueIdSchema } from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { RETRY_MS } from '../writer/outage.ts';
import { createWriter, type Writer } from '../writer/writer.ts';
import { createPricing, type Pricing } from './pricing.ts';
import type { AskRecord, CachedQuery } from './queries.ts';

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const RUNG0 = 'rung0-ring';
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const QUESTION: CachedQuery = {
  league: LEAGUE,
  rung0Hash: RUNG0,
  windowMs: 172_800_000,
  rulesV: 1,
  ownKey: 'own-key-k',
} as const;

const paidRun = (origin: string, ts: number): AskRecord => ({
  kind: 'run',
  ts,
  runId: `run-${origin}`,
  replayOf: null,
  league: LEAGUE,
  origin,
  itemHash: itemHash('Sapphire Ring'),
  itemText: 'Sapphire Ring',
  rung0Hash: RUNG0,
  category: 'ring',
  status: 'ok',
  answer: `{"runId":"run-${origin}"}`,
  answerV: 1,
  refusal: null,
  searches: 1,
  fetches: 1,
  rulesV: 1,
  ownKey: 'own-key-k',
});

type Rig = {
  readonly mono: FakeMonoClock;
  readonly writer: Writer;
  readonly pricing: Pricing;
};

/** `failing(n)` is the fake disk: true makes batch attempt `n` (from 1) fail with SQLITE_FULL. */
const rig = (failing: (attempt: number) => boolean): Rig => {
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(NOW), mono);
  const db = migratedMemoryDb(M1_FOLDERS);
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  let attempts = 0;
  const fault = (): string | null => {
    attempts += 1;
    return failing(attempts) ? 'SQLITE_FULL' : null;
  };
  const writer = createWriter({ db, appender, clocks, logger: silent, fault });
  return { mono, writer, pricing: createPricing({ writer, readDb: db, clocks }) };
};

const originOf = (pricing: Pricing): unknown => {
  const hit = pricing.cachedAnswer(QUESTION);
  return hit.ok && hit.value !== null
    ? { origin: hit.value.origin, fromMemory: hit.value.fromMemory }
    : hit;
};

describe('cached origin', () => {
  it('the newer held quick answer, then its committed row, then a lone market-watch row name their origins', async () => {
    const r = rig((attempt) => attempt === 2);
    const older = r.pricing.recordAsk(paidRun('market-watch', NOW - 60_000));
    await r.mono.advanceAsync(0);
    await older;
    const quick = r.pricing.recordAsk(paidRun('quick', NOW));
    await r.mono.advanceAsync(0);

    expect(originOf(r.pricing)).toEqual({ origin: 'quick', fromMemory: true });
    await quick;
    await r.mono.advanceAsync(RETRY_MS);
    await r.writer.drain();
    expect(originOf(r.pricing)).toEqual({ origin: 'quick', fromMemory: false });

    const lone = rig(() => false);
    const only = lone.pricing.recordAsk(paidRun('market-watch', NOW - 60_000));
    await lone.mono.advanceAsync(0);
    await only;
    expect(originOf(lone.pricing)).toEqual({ origin: 'market-watch', fromMemory: false });
  });
});

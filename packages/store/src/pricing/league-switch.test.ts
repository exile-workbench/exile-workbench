// @layer unit. S16 AC43, S25 R8a (amendment of 09.12.2026): the 48 h price cache across a league switch: a run written
// under league A answers A, never B, and answers A again after switching back.
import { describe, expect, it } from 'vitest';
import { itemHash, LeagueIdSchema, type LeagueId } from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { createWriter } from '../writer/writer.ts';
import { createPricing, type Pricing } from './pricing.ts';
import type { AskRecord } from './queries.ts';

const NOW = Date.UTC(2026, 11, 9, 16, 0, 0);
const OLD = LeagueIdSchema.parse('Forbidden Rites');
const NEW = LeagueIdSchema.parse('Conquerors of Wraeclast');
const RUNG0 = 'rung0-ring';
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const runIn = (league: LeagueId): AskRecord => ({
  kind: 'run',
  ts: NOW,
  runId: `run-${league}`,
  replayOf: null,
  league,
  origin: 'panel',
  itemHash: itemHash('Sapphire Ring'),
  itemText: 'Sapphire Ring',
  rung0Hash: RUNG0,
  category: 'ring',
  status: 'ok',
  answer: `{"runId":"run-${league}"}`,
  answerV: 1,
  refusal: null,
  searches: 1,
  fetches: 1,
  rulesV: 1,
  ownKey: 'own-key-k',
});

const pricingOf = (): { readonly pricing: Pricing; readonly mono: FakeMonoClock } => {
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(NOW), mono);
  const db = migratedMemoryDb(M1_FOLDERS);
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  const writer = createWriter({ db, appender, clocks, logger: silent, fault: () => null });
  return { pricing: createPricing({ writer, readDb: db, clocks }), mono };
};

/** One recorded run, committed (the writer's batch runs on the fake monotonic clock). */
const record = async (o: ReturnType<typeof pricingOf>, league: LeagueId): Promise<boolean> => {
  const written = o.pricing.recordAsk(runIn(league));
  await o.mono.advanceAsync(0);
  return (await written).ok;
};

/** The answer the cache holds for the league, null with no hit. */
const hitOf = (pricing: Pricing, league: LeagueId): unknown => {
  const hit = pricing.cachedAnswer({
    league,
    rung0Hash: RUNG0,
    windowMs: 172_800_000,
    rulesV: 1,
    ownKey: 'own-key-k',
  });
  return hit.ok && hit.value !== null ? hit.value.answer : null;
};

describe('the 48 h price cache across a league switch', () => {
  // Review W5: a run still held in memory (its batch not yet committed) answers its own league only.
  it('a held run of the old league never answers the new one before its row is written', async () => {
    const rig = pricingOf();
    const written = rig.pricing.recordAsk(runIn(OLD));

    expect(hitOf(rig.pricing, OLD)).toBe(`{"runId":"run-${OLD}"}`);
    expect(hitOf(rig.pricing, NEW)).toBeNull();

    await rig.mono.advanceAsync(0);
    expect((await written).ok).toBe(true);
  });

  it('a run under the old league never answers the new one, and answers the old one again after switching back', async () => {
    const rig = pricingOf();
    const { pricing } = rig;
    expect(await record(rig, OLD)).toBe(true);

    expect(hitOf(pricing, OLD)).toBe(`{"runId":"run-${OLD}"}`);
    expect(hitOf(pricing, NEW)).toBeNull();

    expect(await record(rig, NEW)).toBe(true);
    expect(hitOf(pricing, NEW)).toBe(`{"runId":"run-${NEW}"}`);
    expect(hitOf(pricing, OLD)).toBe(`{"runId":"run-${OLD}"}`);
  });
});

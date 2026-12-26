// @layer module. S35 R12 (AC12's store half): the export-pg build streams upserted by old id, the newer line of one character
// id winning, a line it cannot map skipped and counted, and a second run changing no row.
import { describe, expect, it, vi } from 'vitest';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { createTestStore, type TestStore } from '../../testing/create-test-store.ts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { BUILD_STREAMS } from './rebuild.ts';

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');
const DAY_FILE = '2026-11-01.jsonl';

const line = (table: string, exportedAt: number, row: Record<string, unknown>): string =>
  `${JSON.stringify({ v: 1, table, exportedAt, row })}\n`;

const character = (level: number): Record<string, unknown> => ({
  id: 7,
  snapshot_id: 1,
  league: LEAGUE,
  account: 'Account1#0001',
  name: 'Character1',
  class: 'Deadeye',
  main_skill: 'Ice Shot',
  level,
  item_set_hash: 'h1',
  payload: '{"skills":[]}',
  first_seen_at: NOW - 1000,
  last_seen_at: NOW - 500,
  last_snapshot_id: 1,
});

// The rebuild yields through the clocks' hop per chunk and the writer waits on the fake clock: turn both until it settles.
const settle = async <T>(t: TestStore, p: Promise<T>): Promise<T> => {
  const state = { done: false };
  const finish = (): void => {
    state.done = true;
  };
  p.then(finish, finish);
  // A bounded poll: its interval timer lets the rebuild's real macrotask yields run between fake-clock turns.
  await vi.waitFor(
    async () => {
      await t.mono.advanceAsync(0);
      expect(state.done).toBe(true);
    },
    { timeout: 4000, interval: 1 },
  );
  return p;
};

const append = async (t: TestStore, stream: string, text: string): Promise<void> => {
  await settle(t, t.archive.append(`${stream}/${DAY_FILE}`, new TextEncoder().encode(text)));
};

describe('rebuild builds', () => {
  it("yields between chunks through the store clocks' hop, as the daemon wires it", async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    await append(
      t,
      BUILD_STREAMS.sightings,
      line('build_sightings', NOW, { snapshot_id: 1, character_id: 7, seen_at: NOW }),
    );
    const before = t.mono.hops();

    await settle(t, t.store.builds.rebuild());

    expect(t.mono.hops()).toBeGreaterThan(before);
  });

  it('two lines of one character id keep the newer, one run and its sightings land, an unmappable line is skipped, a second run changes no row', async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    await append(
      t,
      BUILD_STREAMS.runs,
      line('build_snapshots', NOW, {
        id: 1,
        league: LEAGUE,
        version: '0.4.0',
        skills: ['Ice Shot'],
        per_skill: 50,
        started_at: NOW - 2000,
        ended_at: NOW - 100,
        ok: true,
        error: null,
        characters: 1,
        written: 1,
      }),
    );
    await append(
      t,
      BUILD_STREAMS.characters,
      line('build_characters', NOW + 1, character(91)) +
        line('build_characters', NOW, character(80)) +
        'not json\n',
    );
    await append(
      t,
      BUILD_STREAMS.sightings,
      line('build_sightings', NOW, { snapshot_id: 1, character_id: 7, seen_at: NOW - 500 }),
    );

    const first = await settle(t, t.store.builds.rebuild());
    const second = await settle(t, t.store.builds.rebuild());

    expect(first).toEqual({
      ok: true,
      value: { runs: 1, characters: 1, sightings: 1, skipped: 1, changed: 3 },
    });
    expect(second).toEqual({
      ok: true,
      value: { runs: 1, characters: 1, sightings: 1, skipped: 1, changed: 0 },
    });
    expect(
      t.store.builds.list({ league: LEAGUE, limit: 50, offset: 0, includePob: false }),
    ).toMatchObject({ ok: true, value: { total: 1, rows: [{ level: 91, lastRunId: 1 }] } });
    expect(t.store.builds.summary(LEAGUE)).toMatchObject({
      ok: true,
      value: { snapshot: { id: 1, source: 'export-pg' }, characters: 1 },
    });
    await settle(t, t.store.close());
  });
});

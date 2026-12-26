// @layer module. S35 R12 (AC12): `daemon --rebuild builds` over a store whose archive holds the three export-pg build
// streams as S11 writes them; the store opening is handed in, so the lock's refusal is the opener's answer.
import { describe, expect, it, vi } from 'vitest';
import { LeagueIdSchema, parseJsonText } from '@exile-workbench/contracts';
import { createTestStore, fullSchemaFolders, type TestStore } from '@exile-workbench/store/testing';
import { fakeClock } from './rebuild.testing.ts';
import { runRebuild, type RebuildOptions } from './rebuild.ts';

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

// The writer waits on the fake clock and the read yields real macrotasks: a bounded poll turns both.
const settle = async <T>(t: TestStore, p: Promise<T>): Promise<T> => {
  const state = { done: false };
  const finish = (): void => {
    state.done = true;
  };
  p.then(finish, finish);
  await vi.waitFor(
    async () => {
      await t.mono.advanceAsync(0);
      expect(state.done).toBe(true);
    },
    { timeout: 4000, interval: 1 },
  );
  return p;
};

const append = async (t: TestStore, table: string, text: string): Promise<void> => {
  const file = `export-pg/${table}/${DAY_FILE}`;
  await settle(t, t.archive.append(file, new TextEncoder().encode(text)));
};

const optionsOver = (out: string[], open: RebuildOptions['open']): RebuildOptions => ({
  mode: 'builds',
  game: 'poe2',
  from: null,
  dataDir: 'mem-data',
  modules: [],
  clock: fakeClock({ ms: NOW }),
  io: {
    stdout: (text) => {
      out.push(text);
    },
    stderr: () => undefined,
  },
  ...(open === undefined ? {} : { open }),
});

describe('rebuild builds', () => {
  it('two lines of one character id keep the newer, one run and its sightings land, the report line names the counts, a second run changes no row, a held daemon.lock exits 2 store.locked', async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    await append(
      t,
      'build_snapshots',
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
      'build_characters',
      line('build_characters', NOW, character(80)) +
        line('build_characters', NOW + 1, character(91)),
    );
    await append(
      t,
      'build_sightings',
      line('build_sightings', NOW, { snapshot_id: 1, character_id: 7, seen_at: NOW - 500 }),
    );
    // The command closes what it opened: the test keeps its store until the end.
    const kept: RebuildOptions['open'] = async () =>
      Promise.resolve({ ok: true, value: { ...t.store, close: async () => Promise.resolve() } });
    const out: string[] = [];

    const first = await settle(t, runRebuild(optionsOver(out, kept)));
    const second = await settle(t, runRebuild(optionsOver(out, kept)));
    const locked = await runRebuild(
      optionsOver(out, async () =>
        Promise.resolve({
          ok: false,
          error: { reason: 'store-locked', detail: 'daemon.lock is held by pid 4242' },
        }),
      ),
    );

    expect([first, second, locked]).toEqual([0, 0, 2]);
    expect(
      out.map((text) => {
        const json = parseJsonText(text);
        return json.ok ? json.value : text;
      }),
    ).toEqual([
      {
        mode: 'builds',
        game: 'poe2',
        exit: 0,
        runs: 1,
        characters: 1,
        sightings: 1,
        skipped: 0,
        changed: 3,
        reason: null,
      },
      {
        mode: 'builds',
        game: 'poe2',
        exit: 0,
        runs: 1,
        characters: 1,
        sightings: 1,
        skipped: 0,
        changed: 0,
        reason: null,
      },
      {
        mode: 'builds',
        game: 'poe2',
        exit: 2,
        reason: 'store-locked: daemon.lock is held by pid 4242',
      },
    ]);
    expect(
      t.store.builds.list({ league: LEAGUE, limit: 50, offset: 0, includePob: false }),
    ).toMatchObject({ ok: true, value: { total: 1, rows: [{ level: 91 }] } });
    await settle(t, t.store.close());
  });
});

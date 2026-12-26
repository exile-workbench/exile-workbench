// @layer module. S23 R26, AC21, D-S23P-3: a recorded dense overview is archived and stored as a PoE1 row with PoE2's
// columns neutral; a body without the type marker, a 500 and an over-cap body are archived, logged and leave the stored pass.
import { parseJsonText } from '@exile-workbench/contracts';
import { createTestStore } from '@exile-workbench/store/testing';
import { describe, expect, it } from 'vitest';
import { migrationFolders } from '../../migration-folders.ts';
import { denseOf, leagueOf, ok, rig, WALL_MS } from './ninja-poe1.testkit.ts';
import { poe1PassRow } from './store-pass.ts';

const DENSE = denseOf();
const LEAGUE = leagueOf();

const WINDOW = 1_800_000;

describe('ninja-poe1 pass', () => {
  it('a recorded overview is archived and stored as one ninja_passes row of an in-memory store, and a body without the type marker, a 500 and an over-cap body are archived, logged and leave the stored pass', async () => {
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: WALL_MS });
    const r = rig({
      // The writer commits its batch on the store's timer: the insert advances the fake monotonic clock (passes.test.ts).
      store: {
        newest: store.ninja.newest,
        insertPass: async (row) => {
          const inserted = store.ninja.insertPass(row);
          await mono.advanceAsync(0);
          return inserted;
        },
      },
      answers: [
        ok(DENSE),
        ok('{"itemOverviews":[]}'),
        ok('{"error":"server"}', 500),
        { kind: 'failure', cause: 'too-large' },
      ],
      game: 'poe1',
    });
    const outcomes = [];
    for (const n of [0, 1, 2, 3]) {
      outcomes.push(await r.run(n * WINDOW));
    }
    expect(outcomes).toEqual(['changed', 'failed', 'failed', 'failed']);
    expect(r.lines.map((l) => [l.game, l.status, l.outcome, l.body === null])).toEqual([
      ['poe1', 200, 'ok', false],
      ['poe1', 200, 'ok', false],
      ['poe1', 500, 'http', false],
      ['poe1', null, 'too-large', true],
    ]);
    expect(r.lines[0]?.body).toBe(DENSE);
    const stored = store.ninja.newest(LEAGUE, 10);
    const rows = stored.ok ? stored.value : [];
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row).toMatchObject({
      league: LEAGUE,
      ts: WALL_MS,
      exalted_per_divine: 0,
      missing: '[]',
      parts: '{}',
      prices: '{}',
      prices_v: 0,
      payload: DENSE,
    });
    expect(row?.divine_chaos).toBeGreaterThanOrEqual(30);
    const types = parseJsonText(row?.types ?? '[]');
    expect(types.ok ? types.value : null).toContain('Currency');
    expect(r.passes.latest(LEAGUE)?.body).toBe(DENSE);
    expect(r.passes.latest(LEAGUE)?.id).toBe(row?.id);
    expect(r.logs.filter((l) => l['event'] === 'ninja-poe1.failed')).toHaveLength(3);
  });

  it('with no stored row the league reads no PoE1 pass', () => {
    const r = rig({ answers: [ok(DENSE)], game: 'poe1' });
    expect(r.passes.latest(LEAGUE)).toBeNull();
  });

  it('priors reads the stored bodies before the newest, newest first, and a pruned payload past the newest 7 is no prior', async () => {
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: WALL_MS });
    const r = rig({ answers: [], game: 'poe1', store: store.ninja });
    for (const i of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
      const row = poe1PassRow({
        league: LEAGUE,
        body: DENSE,
        bodySha256: `p${String(i)}`,
        wallMs: i,
      });
      const inserted = store.ninja.insertPass({ ...row, payload: `pass ${String(i)}` });
      await mono.advanceAsync(0);
      expect((await inserted).ok).toBe(true);
    }

    expect(r.passes.priors(LEAGUE, 6)).toEqual([8, 7, 6, 5, 4, 3].map((i) => `pass ${String(i)}`));
    // Passes 1 and 2 are past the newest 7: their payloads are '' (S17 R15), so eight asked give six.
    expect(r.passes.priors(LEAGUE, 8)).toEqual(r.passes.priors(LEAGUE, 6));
    expect(r.passes.priors(leagueOf(), 0)).toEqual([]);
  });
});

// @layer module. S34 R12, R13, R17, AC17: the search door's three rows (a fresh call, a page fetch, a pure replay) as
// written, and the replay reads over them: the anchor is the fresh row only, its family newest first.
import { describe, expect, it } from 'vitest';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { createTestStore } from '../../testing/create-test-store.ts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import type { AgentSearchDraft } from './types.ts';

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Allflame');
const HASH = 'a'.repeat(64);

const row = (over: Partial<AgentSearchDraft>): AgentSearchDraft => ({
  ts: NOW,
  league: LEAGUE,
  queryHash: HASH,
  shapeHash: null,
  query: '{"query":{"status":{"option":"securable"}}}',
  top: 2,
  offset: 0,
  queryId: 'Qm4rXk7bT',
  total: 3,
  resultIds: '["a","b","c"]',
  listings: '[]',
  fetchError: null,
  replayOf: null,
  match: null,
  purpose: 'find_upgrades_for_slot Ring1',
  build: null,
  searches: 1,
  fetches: 1,
  ...over,
});

describe('agent_searches rows', () => {
  it('a fresh call, a page fetch and a pure replay write three rows with R17 replay_of and NULLs', async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    const run = async <T>(write: Promise<T>): Promise<T> => {
      await t.mono.advanceAsync(0);
      return write;
    };
    const { searches } = t.store.agent;
    const fresh = await run(searches.insert(row({})));
    const page = await run(
      searches.insert(
        row({ ts: NOW + 1, offset: 1, resultIds: null, replayOf: 1, match: 'exact', searches: 0 }),
      ),
    );
    const replay = await run(
      searches.insert(
        row({
          ts: NOW + 2,
          offset: 1,
          resultIds: null,
          listings: null,
          replayOf: 2,
          match: 'exact',
          searches: 0,
          fetches: 0,
        }),
      ),
    );
    expect([fresh, page, replay]).toEqual([
      { ok: true, value: 1 },
      { ok: true, value: 2 },
      { ok: true, value: 3 },
    ]);

    const anchor = searches.newestAnchor({ league: LEAGUE, sinceTs: NOW - 1, queryHash: HASH });
    expect(anchor.ok && anchor.value?.id).toBe(1);
    const family = searches.rowsOf(1);
    expect(
      family.ok && family.value.map((r) => [r.id, r.replayOf, r.resultIds, r.listings === null]),
    ).toEqual([
      [2, 1, null, false],
      [1, null, '["a","b","c"]', false],
    ]);
    const stale = searches.newestAnchor({ league: LEAGUE, sinceTs: NOW + 1, queryHash: HASH });
    expect(stale).toEqual({ ok: true, value: null });
    await run(t.store.close());
  });
});

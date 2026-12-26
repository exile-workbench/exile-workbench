// @layer module. S35 R2, R9 (AC9): agent_characters as the character doors write it: a fresh call, a full replay and a
// refusal are three rows, GGG's bytes only in the first, and the replay window still finds the fetching row.
import { describe, expect, it } from 'vitest';
import { createTestStore } from '../../testing/create-test-store.ts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import type { AgentCharacterDraft } from './types.ts';

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const ITEMS = '{"items":[],"character":{"name":"Character2"}}';
const PASSIVES = '{"hashes":[1,2]}';

const draftOf = (over: Partial<AgentCharacterDraft>): AgentCharacterDraft => ({
  ts: NOW,
  game: 'poe1',
  account: 'Account1#0001',
  name: 'Character2',
  status: 200,
  list: null,
  items: null,
  passives: null,
  body: null,
  fetchedAt: null,
  replayOf: null,
  refusal: null,
  ...over,
});

describe('agent_characters rows', () => {
  it("a fresh call, a full replay and a refusal write three rows, GGG's bytes only in the first", async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    const run = async <T>(write: Promise<T>): Promise<T> => {
      await t.mono.advanceAsync(0);
      return write;
    };
    const { characters } = t.store.agent;

    const ids = [
      await run(characters.insert(draftOf({ items: ITEMS, passives: PASSIVES, fetchedAt: NOW }))),
      await run(characters.insert(draftOf({ ts: NOW + 180_000, replayOf: 1 }))),
      await run(
        characters.insert(draftOf({ ts: NOW + 240_000, status: 429, refusal: 'agent cap' })),
      ),
      // A list call has no name.
      await run(characters.insert(draftOf({ name: null, list: '[]', fetchedAt: NOW }))),
    ];

    expect(ids).toEqual([
      { ok: true, value: 1 },
      { ok: true, value: 2 },
      { ok: true, value: 3 },
      { ok: true, value: 4 },
    ]);
    const key = {
      game: 'poe1',
      account: 'Account1#0001',
      name: 'Character2',
      sinceTs: NOW,
    } as const;
    // The replay and the refusal rows hold no half: the window still answers the row that fetched it.
    const items = characters.freshOf({ ...key, half: 'items' });
    expect(items.ok && [items.value?.id, items.value?.items, items.value?.fetchedAt]).toEqual([
      1,
      ITEMS,
      NOW,
    ]);
    const passives = characters.freshOf({ ...key, half: 'passives' });
    expect(passives.ok && passives.value?.id).toBe(1);
    const list = characters.freshOf({ ...key, name: null, half: 'list' });
    expect(list.ok && [list.value?.id, list.value?.name]).toEqual([4, null]);
    expect(characters.freshOf({ ...key, game: 'poe2', half: 'items' })).toEqual({
      ok: true,
      value: null,
    });
    await run(t.store.close());
  });
});

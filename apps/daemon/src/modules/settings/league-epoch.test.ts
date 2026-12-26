// @layer unit. S16 A16 (amendment of 11.12.2026, review W1-W4): the league epoch per game and its meta store.
import type { Game, Result } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import {
  createEpochKeeper,
  metaEpochStore,
  type EpochStore,
  type LeagueEpoch,
  type StoredEpoch,
} from './league-epoch.ts';

const T = 1_800_000_000_000;
const BEFORE = ['Standard', 'Hardcore'] as const;
const RELEASE = [
  'Conquerors of Wraeclast',
  'HC Conquerors of Wraeclast',
  'Early Access Standard',
  'Early Access Hardcore',
  'Standard',
  'Hardcore',
] as const;

/** A store holding `initial` per game, every write logged; `failWrites` rejects them. */
const memory = (initial: Partial<Record<Game, StoredEpoch>> = {}) => {
  const held = new Map<Game, StoredEpoch>();
  for (const game of ['poe1', 'poe2'] as const) {
    const value = initial[game];
    if (value !== undefined) {
      held.set(game, value);
    }
  }
  const state = { failWrites: false, writes: 0 };
  const store: EpochStore = {
    get: (game) => held.get(game) ?? 'none',
    put: async (game, epoch) => {
      state.writes += 1;
      if (state.failWrites) {
        return Promise.reject(new Error('disk full (test)'));
      }
      held.set(game, epoch);
      return Promise.resolve();
    },
  };
  const warnings: string[] = [];
  return { held, state, store, warnings, warn: (_f: object, msg: string) => warnings.push(msg) };
};

const stored = (ids: readonly string[], atMs: number): LeagueEpoch => ({
  ids: JSON.stringify(ids.toSorted((a, b) => (a < b ? -1 : 1))),
  atMs,
});

describe('league epoch', () => {
  it('a restart answers by the stored epoch before any read (a read is no condition of a hit), 0 with none stored', async () => {
    const m = memory({ poe1: stored(BEFORE, 7), poe2: stored(BEFORE, 5) });
    const keeper = createEpochKeeper(m.store, m.warn, T);
    expect([keeper.epochMs('poe1'), keeper.epochMs('poe2')]).toEqual([7, 5]);
    await keeper.mark('poe2', BEFORE, T);
    expect([keeper.epochMs('poe1'), keeper.epochMs('poe2')]).toEqual([7, 5]);
    expect(createEpochKeeper(memory().store, m.warn, T).epochMs('poe1')).toBe(0);
  });

  it('first read with nothing stored: PoE2 starts an epoch at the read, PoE1 adopts its set at 0', async () => {
    const m = memory();
    const keeper = createEpochKeeper(m.store, m.warn, T);
    await keeper.mark('poe2', RELEASE, T);
    await keeper.mark('poe1', ['Standard', 'Hardcore', 'Mercenaries'], T);
    expect([keeper.epochMs('poe1'), keeper.epochMs('poe2')]).toEqual([0, T]);
    expect(m.held.get('poe1')).toEqual(stored(BEFORE, 0));
    // The pre-1.0 PoE2 set (Standard, Hardcore of 09.12.2026) read first is adopted at 0: its cache stays.
    const before = createEpochKeeper(memory().store, m.warn, T);
    await before.mark('poe2', ['Forbidden Rites', ...BEFORE], T);
    expect(before.epochMs('poe2')).toBe(0);
  });

  it('W1: only the permanent ids count: an event or challenge league coming or going keeps the epoch, a new permanent one moves it', async () => {
    const m = memory({ poe2: stored(BEFORE, 5) });
    const keeper = createEpochKeeper(m.store, m.warn, T);
    await keeper.mark('poe2', ['Forbidden Rites', 'HC Forbidden Rites', ...BEFORE], T);
    await keeper.mark('poe2', ['Some Event', ...BEFORE].toReversed(), T + 1);
    expect(keeper.epochMs('poe2')).toBe(5);
    await keeper.mark('poe2', RELEASE, T + 2);
    expect(keeper.epochMs('poe2')).toBe(T + 2);
    expect(m.held.get('poe2')).toEqual(stored(RELEASE.slice(2), T + 2));
  });

  it('W2: a good read with no permanent id (empty or truncated) starts no epoch and writes nothing', async () => {
    const m = memory();
    const keeper = createEpochKeeper(m.store, m.warn, T);
    await keeper.mark('poe2', [], T);
    await keeper.mark('poe2', ['Conquerors of Wraeclast'], T);
    expect(keeper.epochMs('poe2')).toBe(0);
    expect(m.state.writes).toBe(0);
  });

  // Review W1 (11.12.2026): a pending write never makes the epoch Infinity: the readers keep a finite time.
  it('W3, W1: a failed write is logged, never thrown, the new epoch holds in memory at once, and the next read writes it', async () => {
    const m = memory({ poe2: stored(BEFORE, 5) });
    const keeper = createEpochKeeper(m.store, m.warn, T);
    m.state.failWrites = true;
    await expect(keeper.mark('poe2', RELEASE, T)).resolves.toBeUndefined();
    expect(keeper.epochMs('poe2')).toBe(T);
    expect(m.warnings).toEqual(['settings.league-epoch-write-failed']);
    m.state.failWrites = false;
    await keeper.mark('poe2', RELEASE, T + 300_000);
    expect(keeper.epochMs('poe2')).toBe(T);
    expect(m.state.writes).toBe(2);
    expect(m.held.get('poe2')).toEqual(stored(RELEASE.slice(2), T));
    await keeper.mark('poe2', RELEASE, T + 600_000);
    expect(m.state.writes).toBe(2);
  });

  it('W4, W1: an unreadable stored epoch is logged and counts as one at the keeper start (finite), then the first read starts one', async () => {
    const m = memory({ poe1: 'unreadable', poe2: 'unreadable' });
    const keeper = createEpochKeeper(m.store, m.warn, T - 5);
    expect([keeper.epochMs('poe1'), keeper.epochMs('poe2')]).toEqual([T - 5, T - 5]);
    expect(m.warnings).toEqual([
      'settings.league-epoch-unreadable',
      'settings.league-epoch-unreadable',
    ]);
    await keeper.mark('poe1', BEFORE, T);
    await keeper.mark('poe2', BEFORE, T);
    expect([keeper.epochMs('poe1'), keeper.epochMs('poe2')]).toEqual([T, T]);
  });
});

describe('metaEpochStore', () => {
  type MetaRead = Result<string | null, { code: 'store.read'; detail: string }>;
  const metaOf = (values: Map<string, string>, read?: (key: string) => MetaRead) => ({
    get: read ?? ((key: string): MetaRead => ({ ok: true, value: values.get(key) ?? null })),
    putDurable: async (key: string, value: string) => {
      values.set(key, value);
      return Promise.resolve();
    },
  });
  const readFails = (): MetaRead => ({
    ok: false,
    error: { code: 'store.read', detail: 'locked (test)' },
  });

  it('writes JSON under settings.league-epoch.<game> and reads it back; absent is none; bad JSON, a bad shape or a failed read is unreadable', async () => {
    const values = new Map<string, string>();
    const store = metaEpochStore(metaOf(values));
    expect(store.get('poe2')).toBe('none');
    await store.put('poe2', stored(BEFORE, T));
    expect(values.get('settings.league-epoch.poe2')).toBe(JSON.stringify(stored(BEFORE, T)));
    expect(store.get('poe2')).toEqual(stored(BEFORE, T));
    values.set('settings.league-epoch.poe1', '{nope');
    expect(store.get('poe1')).toBe('unreadable');
    values.set('settings.league-epoch.poe1', JSON.stringify({ ids: 1, atMs: 'x' }));
    expect(store.get('poe1')).toBe('unreadable');
    expect(metaEpochStore(metaOf(values, readFails)).get('poe2')).toBe('unreadable');
  });
});

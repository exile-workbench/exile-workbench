// @layer module. S29 R8, AC7: what a scheduled tick skips and what a Run now passes.
import type { TestStore } from '@exile-workbench/store/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { GameView } from '../../define-module.ts';
import { NOW, stashRig } from './stash-rig.testing.ts';

const closeAll = async (opened: TestStore[]): Promise<void> => {
  await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
};

describe('stash tick skip', () => {
  const opened: TestStore[] = [];
  afterEach(async () => closeAll(opened));

  it('a complete snapshot 299999 ms old sends nothing on a scheduled tick, 300000 ms walks, a Run now walks at 1 ms, and with onlyWhilePoe1Runs a report of no game running skips while no report walks', async () => {
    const r = stashRig(opened);
    await r.tick();
    const first = r.sent().length;
    r.time.now = NOW + 299_999;
    expect(await r.tick()).toBe('yielded');
    expect(r.sent()).toHaveLength(first);
    r.time.now = NOW + 300_000;
    expect(await r.tick()).toBe('changed');
    expect(r.sent()).toHaveLength(2 * first);
    r.time.now = NOW + 300_001;
    expect(await r.tick('run-now')).toBe('changed');
    expect(r.sent()).toHaveLength(3 * first);

    const game: { view: GameView } = { view: { running: false, reportedAtMs: NOW } };
    const only = stashRig(opened, {
      deps: { onlyWhilePoe1Runs: () => true, presence: () => game.view },
    });
    expect(await only.tick()).toBe('yielded');
    game.view = { running: false, reportedAtMs: NOW, game: 'poe1' };
    expect(await only.tick()).toBe('yielded');
    expect(only.sent()).toEqual([]);
    game.view = { running: null, reportedAtMs: null };
    expect(await only.tick()).toBe('changed');
  });

  it('with onlyWhilePoe1Runs a running PoE1, a report of PoE2 closed and a Run now walk, and an incomplete snapshot is never young', async () => {
    const game: { view: GameView } = { view: { running: true, reportedAtMs: NOW, game: 'poe1' } };
    const r = stashRig(opened, {
      deps: { onlyWhilePoe1Runs: () => true, presence: () => game.view },
    });
    expect(await r.tick()).toBe('changed');
    r.time.now = NOW + 300_000;
    game.view = { running: false, reportedAtMs: NOW, game: 'poe2' };
    expect(await r.tick()).toBe('changed');
    r.time.now = NOW + 600_000;
    game.view = { running: false, reportedAtMs: NOW };
    expect(await r.tick('run-now')).toBe('changed');

    const cut = stashRig(opened);
    const whole = cut.answers.get('3');
    cut.answers.delete('3');
    cut.answers.set('3', { status: 500, headers: {}, body: new Uint8Array() });
    expect(await cut.tick()).toBe('failed');
    if (whole !== undefined) {
      cut.answers.set('3', whole);
    }
    cut.time.now = NOW + 1;
    expect(await cut.tick()).toBe('changed');
  });

  it('a disabled worker, no league, no account and no client yield and send nothing, a Run now included', async () => {
    const off = [
      { enabled: () => false },
      { league: () => null },
      { account: () => null },
      { stashTabs: () => undefined },
    ];
    for (const deps of off) {
      const r = stashRig(opened, { deps });
      expect(await r.tick('run-now')).toBe('yielded');
      expect([r.sent(), r.tabs(), r.snapshots()]).toEqual([[], [], []]);
    }
  });
});

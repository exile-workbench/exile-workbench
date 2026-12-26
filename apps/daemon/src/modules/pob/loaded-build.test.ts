// @layer unit. S48 R29, R30, D-S48-15 / AC25: the loaded build kept per game over a restart, and null for what was never loaded or cannot be read.
import { flush } from '@exile-workbench/config/testing';
import type { LoadedBuild } from '@exile-workbench/contracts/pob';
import { parseJsonText } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createLoadedBuilds } from './loaded-build.ts';

const BUILD: LoadedBuild = {
  class: 'Deadeye',
  mainSkill: 'Lightning Arrow',
  level: 88,
  league: 'Standard',
  loadedAtMs: 1_800_000_000_000,
} as const;

const KEY = 'loaded_build:poe2';

const UNREAD = 'pob.loaded-build-unread';

type DiskState = 'whole' | 'broken' | 'busy';

const world = (rows = new Map<string, string>(), state: DiskState = 'whole') => {
  const warned: unknown[] = [];
  const disk = { state };
  const make = () =>
    createLoadedBuilds({
      meta: {
        get: (key) =>
          disk.state === 'busy'
            ? { ok: false, error: { detail: 'SQLITE_BUSY' } }
            : { ok: true, value: rows.get(key) ?? null },
        putDurable: async (key, value) => {
          if (disk.state === 'broken') {
            throw new Error('SQLITE_FULL');
          }
          rows.set(key, value);
          return Promise.resolve();
        },
      },
      warn: (fields, line) => {
        warned.push([fields, line]);
      },
    });
  return { rows, warned, make, disk };
};

describe('S48 R30: the loaded build', () => {
  it('is answered by a keeper made anew over the same store, for its own game, with no other member stored', () => {
    const { rows, make } = world();
    make().loading('poe2')(BUILD);

    const again = make();
    expect([again.of('poe2'), again.of('poe1')]).toEqual([BUILD, null]);
    expect([...rows.keys()]).toEqual([KEY]);
    expect(parseJsonText(rows.get(KEY) ?? '')).toEqual({ ok: true, value: BUILD });
  });

  it('is the last load, whatever the wall clock says, and the proposal of an older load never stands over a newer load', () => {
    const { make } = world();
    const held = make();
    // The clock was set back between the two.
    const newer = { ...BUILD, class: 'Lich', loadedAtMs: BUILD.loadedAtMs - 60_000 };
    const older = held.loading('poe2');
    older(BUILD);
    const last = held.loading('poe2');
    last({ ...newer, mainSkill: null });
    last(newer);
    older({ ...BUILD, mainSkill: 'Barrage' });

    expect([held.of('poe2'), make().of('poe2')]).toEqual([newer, newer]);
  });

  it('is the own object of each caller: a change of it changes no other answer', () => {
    const { make } = world();
    const held = make();
    held.loading('poe2')(BUILD);
    Object.assign(held.of('poe2') ?? {}, { class: 'Changed' });

    expect(held.of('poe2')).toEqual(BUILD);
  });

  it('is null when the stored value cannot be read, told once for each game', () => {
    const odd = ['{', '[]', '{"class":"Deadeye"}', JSON.stringify({ ...BUILD, level: 'high' })];
    for (const text of odd) {
      const { make, warned } = world(
        new Map([
          [KEY, text],
          ['loaded_build:poe1', text],
        ]),
      );
      const held = make();
      expect([held.of('poe2'), held.of('poe2'), held.of('poe1')], text).toEqual([null, null, null]);
      expect(warned, text).toEqual([
        [{ game: 'poe2', reason: 'the stored text is not a loaded build' }, UNREAD],
        [{ game: 'poe1', reason: 'the stored text is not a loaded build' }, UNREAD],
      ]);
    }
  });

  it('is null when the store cannot be read, told once, and read again by the next call', () => {
    const { make, warned, disk } = world(new Map([[KEY, JSON.stringify(BUILD)]]), 'busy');
    const held = make();
    expect([held.of('poe2'), held.of('poe2')]).toEqual([null, null]);
    expect(warned).toEqual([[{ game: 'poe2', reason: 'SQLITE_BUSY' }, UNREAD]]);

    disk.state = 'whole';
    expect(held.of('poe2')).toEqual(BUILD);
  });

  it('holds in this run when the write failed, and the log says so', async () => {
    const { warned, make } = world(new Map(), 'broken');
    const held = make();
    held.loading('poe2')(BUILD);
    await flush();

    expect(held.of('poe2')).toEqual(BUILD);
    expect(make().of('poe2')).toBeNull();
    expect(warned).toEqual([
      [{ game: 'poe2', reason: 'SQLITE_FULL' }, 'pob.loaded-build-not-kept'],
    ]);
  });
});

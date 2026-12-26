// @layer unit. S48 R36 / AC36: the loaded characters kept per game over a restart, the last load of each name.
import { flush } from '@exile-workbench/config/testing';
import type { LoadedCharacter } from '@exile-workbench/contracts/pob';
import { describe, expect, it } from 'vitest';
import { metaRows } from '../../kept-in-meta.testing.ts';
import { createLoadedCharacters, MAX_CODE, MAX_CODES, MAX_LOADED } from './loaded-characters.ts';

const character = (name: string, level = 40): LoadedCharacter => ({
  name,
  code: `code-${name}-${String(level)}`,
  baseClass: 'Witch',
  build: { class: 'Lich', mainSkill: null, level, loadedAtMs: 1000 },
});

const KEY = 'loaded_characters:poe2';

const world = (stored?: Map<string, string>) => {
  const warned: unknown[] = [];
  const { meta, ...store } = metaRows(stored);
  const make = () =>
    createLoadedCharacters({
      meta,
      warn: (fields, line) => {
        warned.push([fields, line]);
      },
    });
  return { ...store, warned, make };
};

describe('S48 R36: the loaded characters', () => {
  it('are answered by a keeper made anew, for their own game, and a load joins those of earlier runs', () => {
    const { make, rows } = world();
    make().loading('poe2')(character('Character1'));
    const again = make();
    again.loading('poe2')(character('Персонаж'));

    const both = [character('Character1'), character('Персонаж')];
    expect([again.of('poe2'), make().of('poe2'), make().of('poe1')]).toEqual([both, both, []]);
    expect([...rows.keys()]).toEqual([KEY]);
  });

  it('hold the last load of a name, the proposal of an older load never over a newer one', () => {
    const { make } = world();
    const held = make();
    const older = held.loading('poe2');
    older(character('Character1', 40));
    held.loading('poe2')(character('Character1', 41));
    older(character('Character1', 39));
    expect(held.of('poe2')).toEqual([character('Character1', 41)]);
  });

  it('are the last loaded ones once there are too many', () => {
    const { make } = world();
    const held = make();
    for (let i = 0; i <= MAX_LOADED; i += 1) {
      held.loading('poe2')(character(`Character${String(i)}`));
    }
    const names = make()
      .of('poe2')
      .map(({ name }) => name);
    expect([names.length, names.at(0), names.at(-1)]).toEqual([
      MAX_LOADED,
      'Character1',
      `Character${String(MAX_LOADED)}`,
    ]);
  });

  it('write nothing over a store that cannot be read, and join it once it can', () => {
    const { make, disk, warned, rows } = world();
    make().loading('poe2')(character('Character1'));
    const stored = rows.get(KEY);
    disk.busy = true;
    const held = make();
    held.loading('poe2')(character('Character2'));
    expect([held.of('poe2'), rows.get(KEY)]).toEqual([[character('Character2')], stored]);
    expect(warned).toEqual([
      [{ game: 'poe2', reason: 'SQLITE_BUSY' }, 'pob.loaded-characters-unread'],
    ]);

    disk.busy = false;
    expect(held.of('poe2')).toEqual([character('Character1'), character('Character2')]);
  });

  it('are none when the stored text is no list of them, and hold in this run when the write failed', async () => {
    const { make, disk, warned } = world(new Map([[KEY, '[{"name":"Character1"}]']]));
    disk.full = true;
    const held = make();
    expect(held.of('poe2')).toEqual([]);
    held.loading('poe2')(character('Character2'));
    await flush();
    expect(held.of('poe2')).toEqual([character('Character2')]);
    expect(warned).toEqual([
      [
        { game: 'poe2', reason: 'the stored text is not a list of loaded characters' },
        'pob.loaded-characters-unread',
      ],
      [{ game: 'poe2', reason: 'SQLITE_FULL' }, 'pob.loaded-characters-not-kept'],
    ]);
  });

  it('hold no code over the bound, the older build of the name gone with it, and say so without the name', () => {
    const { make, warned } = world();
    const held = make();
    held.loading('poe2')(character('Character1'));
    held.loading('poe2')({ ...character('Character1', 41), code: 'x'.repeat(MAX_CODE + 1) });
    expect([held.of('poe2'), make().of('poe2')]).toEqual([[], []]);
    expect(warned).toEqual([
      [
        { game: 'poe2', reason: `a code of ${String(MAX_CODE + 1)} characters` },
        'pob.loaded-characters-not-kept',
      ],
    ]);
  });

  it('are the last loaded ones whose codes fit together', () => {
    const { make } = world();
    const held = make();
    const count = MAX_CODES / MAX_CODE + 1;
    for (let i = 0; i < count; i += 1) {
      const name = `Character${String(i)}`;
      held.loading('poe2')({ ...character(name), code: 'x'.repeat(MAX_CODE) });
    }
    const names = make()
      .of('poe2')
      .map(({ name }) => name);
    expect([names.length, names.at(0)]).toEqual([count - 1, 'Character1']);
  });
});

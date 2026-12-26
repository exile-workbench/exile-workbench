// @layer unit. S6 R21: readBasesFile reads a PoB2 Bases entry keyed by its name and one keyed by its metadata path with a `name` field (PoB2 875a23c7).
import { describe, expect, it } from 'vitest';
import { readBasesFile } from './poe2-lua.mjs';

const entry = (key: string, nameLine: string) =>
  [
    `itemBases["${key}"] = {`,
    ...(nameLine === '' ? [] : [nameLine]),
    '\ttype = "Bow",',
    '\tquality = 20,',
    '\ttags = { bow = true, default = true, },',
    '\timplicitModTypes = { },',
    '\treq = { level = 5, },',
    '}',
  ].join('\n');

describe('readBasesFile', () => {
  it('names a row by its key when the entry has no name field', () => {
    const read = readBasesFile(entry('Shortbow', ''), 'bow');

    expect(read.errors).toEqual([]);
    expect(read.rows.map((r) => [r['name'], r['type'], r['quality']])).toEqual([
      ['Shortbow', 'Bow', 20],
    ]);
  });

  it('names a row by its name field when PoB2 keys the entry by its metadata path', () => {
    const lua = [
      entry('Metadata/Items/Weapons/TwoHandWeapons/Bows/FourBow2', '\tname = "Shortbow",'),
      entry('Metadata/Items/Weapons/TwoHandWeapons/Bows/FourBow2Cruel', '\tname = "Shortbow",'),
    ].join('\n');

    const read = readBasesFile(lua, 'bow');

    expect(read.errors).toEqual([]);
    expect(read.rows.map((r) => r['name'])).toEqual(['Shortbow', 'Shortbow']);
  });

  it('reads the jewel sockets a base may have, a number field since PoB2 128128fd6', () => {
    const lua = entry('Bejewelled Greatsword', '\tjewelSocketLimit = 2,');

    const read = readBasesFile(lua, 'sword');

    expect(read.errors).toEqual([]);
    expect(read.rows.map((r) => r['jewelSocketLimit'])).toEqual([2]);
  });
});

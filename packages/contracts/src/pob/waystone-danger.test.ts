// @layer unit. S40 R29 / AC58: which item text POST /pob/waystone takes, and that its answer keeps every state apart.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { isWaystone, WaystoneDangerSchema, WaystoneRequestSchema } from './waystone-danger.ts';

const copied = (file: string): string => readFixture(`packages/game-data/test/fixtures/${file}`);

const OK = {
  status: 'ok',
  build: { name: 'Oracle, Comet', level: 92, importedAt: '2026-12-24T07:00:00.000Z' },
  modifiers: [
    {
      kind: 'measured',
      line: '28% increased Monster Damage',
      ...{ hitsLostPct: 24.1, damageLostPct: 0, recoveryLostPct: 0 },
    },
    { kind: 'not-measured', line: 'Monsters fire 2 additional Projectiles' },
  ],
  whole: { hitsLostPct: 24.1, damageLostPct: 0, unmeasured: 1 },
} as const;

describe('the waystone request', () => {
  it('takes the copy of a PoE2 waystone, with either line end', () => {
    const itemText = copied('poe2/tfx/waystone-rare.txt').replaceAll('\r\n', '\n');

    expect(WaystoneRequestSchema.safeParse({ itemText }).success).toBe(true);
    expect(isWaystone(itemText.replaceAll('\n', '\r\n'))).toBe(true);
  });

  it.each([
    ['a ring', copied('poe2/tfx/ring-rare.txt')],
    ['a PoE1 map', 'Item Class: Maps\nRarity: Rare\nDire Vault\nStrand Map'],
    ['a text over the bound', `Item Class: Waystones\n${'x'.repeat(16_384)}`],
  ])('refuses %s', (_name, itemText) => {
    expect(WaystoneRequestSchema.safeParse({ itemText }).success).toBe(false);
  });
});

describe('the waystone answer', () => {
  it.each([
    OK,
    { ...OK, whole: { ...OK.whole, atLeast: true } },
    { status: 'no-build' },
    { status: 'unidentified' },
    { status: 'failed', reason: 'Path of Building is off.' },
  ])('takes $status', (answer) => {
    expect(WaystoneDangerSchema.parse(answer)).toEqual(answer);
  });

  it.each([
    ['a measured line with no figure', { kind: 'measured', line: 'x' }],
    ['a figure on a line that has none', { kind: 'not-measured', line: 'x', hitsLostPct: 0 }],
    ['a kind it does not know', { kind: 'safe', line: 'x' }],
  ])('refuses %s', (_name, modifier) => {
    expect(WaystoneDangerSchema.safeParse({ ...OK, modifiers: [modifier] }).success).toBe(false);
  });
});

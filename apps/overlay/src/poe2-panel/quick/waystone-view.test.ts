// @layer unit. S20 R32, AC27: the order, the marks, the numbers and the words of a waystone's danger.
import type { WaystoneDanger, WaystoneModifier } from '@exile-workbench/contracts/pob';
import { describe, expect, it } from 'vitest';
import { viewOf } from './waystone-view.ts';

const NOW = Date.UTC(2026, 11, 24, 9);
const HOUR = 3_600_000;

type Ok = Extract<WaystoneDanger, { status: 'ok' }>;

/** The shares of the hits, the damage and the recovery lost. */
const lost = (
  line: string,
  ...[hits = 0, damage = 0, recovery = 0]: readonly number[]
): Extract<WaystoneModifier, { kind: 'measured' }> => ({
  ...{ kind: 'measured', line },
  ...{ hitsLostPct: hits, damageLostPct: damage, recoveryLostPct: recovery },
});

const okOf = (
  modifiers: readonly WaystoneModifier[],
  whole: Partial<Ok['whole']> = {},
  hoursAgo = 3,
): Ok => ({
  status: 'ok',
  build: {
    ...{ name: 'Oracle, Comet', level: 92 },
    importedAt: new Date(NOW - hoursAgo * HOUR).toISOString(),
  },
  modifiers,
  whole: { hitsLostPct: 0, damageLostPct: 0, unmeasured: 0, ...whole },
});

describe('the rows of a waystone', () => {
  it('stand by the hits lost, then those that cost damage alone, recovery alone, then the not measured ones; the rest is a count', () => {
    const view = viewOf(
      okOf([
        { kind: 'loot', line: '15% increased Rarity' },
        { kind: 'not-measured', line: 'Monsters fire 2 additional Projectiles' },
        lost('less recovery', 0, 0, 60),
        lost('curse', 0, 39),
        lost('small', 4.2),
        { kind: 'no-effect', line: 'Stun Buildup' },
        { kind: 'loot', line: 'pack size' },
        lost('big', 32.4, 2),
      ]),
      NOW,
    );

    expect(view.rows.map(({ line }) => line)).toEqual([
      'big',
      'small',
      'curse',
      'less recovery',
      'Monsters fire 2 additional Projectiles',
    ]);
    expect(view.rows.map(({ figures }) => figures)).toMatchObject([
      { mark: 'deadly', hits: '−32%', damage: '−2%', recovery: '' },
      { mark: null, hits: '−4%', damage: '', recovery: '' },
      { mark: null, hits: '', damage: '−39%', recovery: '' },
      { mark: null, hits: '', damage: '', recovery: '−60%' },
      null,
    ]);
    expect(view.counts).toEqual(['1 without effect', '2 loot only']);
  });

  it.each([
    [25, 'deadly', '−25%'],
    [24.9, 'painful', '−24%'],
    [10, 'painful', '−10%'],
    [9.9, null, '−9%'],
    [0.4, null, '−0.4%'],
    [-3.2, null, '+3%'],
  ])('%f of the hits lost reads %s, %s', (hits, mark, text) => {
    expect(viewOf(okOf([lost('x', hits)]), NOW).rows[0]?.figures).toMatchObject({
      mark,
      hits: text,
    });
  });

  it("show the game's words without the ranges and marks of an advanced copy", () => {
    const lines = [
      '28(26-30)% increased Monster Damage',
      '-4(-4--3)% maximum Player Resistances',
      'Area has patches of Shocked Ground — Unscalable Value',
      'Players in Area are 20% Delirious (enchant)',
      'Monsters have 293(260-300)% increased Critical Hit Chance — Unscalable Value\n+26(26-30)% to Monster Critical Damage Bonus',
    ].map((line): WaystoneModifier => ({ kind: 'not-measured', line }));

    expect(viewOf(okOf(lines), NOW).rows.map(({ line }) => line)).toEqual([
      '28% increased Monster Damage',
      '-4% maximum Player Resistances',
      'Area has patches of Shocked Ground',
      'Players in Area are 20% Delirious',
      'Monsters have 293% increased Critical Hit Chance\n+26% to Monster Critical Damage Bonus',
    ]);
  });
});

describe('a loss that is only a lower bound', () => {
  const curse = { ...lost('curse', 21, 0.4, 12), atLeast: true } as const;

  it('says so at each figure that is a loss, on its row and on the whole map', () => {
    const view = viewOf(
      okOf([curse, lost('x', 5)], { hitsLostPct: 25, damageLostPct: 2, atLeast: true }),
      NOW,
    );

    expect(view.rows.map(({ figures }) => figures?.atLeast)).toEqual([
      { hits: true, damage: true, recovery: true },
      { hits: false, damage: false, recovery: false },
    ]);
    expect(view.whole?.figures.atLeast).toEqual({ hits: true, damage: true, recovery: false });
  });

  it('is said of no gain and of no empty figure', () => {
    const view = viewOf(okOf([{ ...lost('curse', -3, 0), atLeast: true }]), NOW);

    expect(view.rows[0]?.figures?.atLeast).toEqual({ hits: false, damage: false, recovery: false });
  });
});

describe('the whole map', () => {
  it('is its own state with its own mark, and says how many modifiers it leaves out', () => {
    const view = viewOf(
      okOf([lost('x', 20)], { hitsLostPct: 41.7, damageLostPct: 0, unmeasured: 2 }),
      NOW,
    );

    expect(view.whole).toMatchObject({
      figures: { mark: 'deadly', hits: '−41%', damage: '0%', recovery: '' },
      leftOut: '2 not measured are left out',
    });
    expect(viewOf(okOf([lost('x', 20)], { unmeasured: 1 }), NOW).whole?.leftOut).toBe(
      '1 not measured is left out',
    );
  });

  it('is not shown when nothing of it was measured, so it never reads as safe', () => {
    const view = viewOf(okOf([{ kind: 'not-measured', line: 'x' }], { unmeasured: 1 }), NOW);

    expect(view).toMatchObject({ whole: null, note: 'No danger here has a number yet.' });
  });
});

describe('the words of a waystone', () => {
  it.each([
    [okOf([]), 'This waystone has no modifiers.'],
    [okOf([{ kind: 'loot', line: 'x' }]), 'Nothing on this waystone hurts the build.'],
    [okOf([lost('x', 5)]), null],
    [{ status: 'unidentified' }, 'Identify the waystone to see what it does to the build.'],
    [{ status: 'no-build' }, 'Load your PoE2 character to see what this waystone does to it.'],
    [{ status: 'failed', reason: 'Path of Building is off.' }, 'Path of Building is off.'],
  ] as const)('%#: %s', (danger, note) => {
    expect(viewOf(danger, NOW).note).toBe(note);
  });

  it.each([
    [3, { name: 'Oracle, Comet', level: 'level 92', age: 'imported 3 h ago', isOld: false }],
    [24, { age: 'imported 24 h ago', isOld: false }],
    [30, { age: 'old build, imported 30 h ago', isOld: true }],
    [80, { age: 'old build, imported 3 d ago', isOld: true }],
  ])('a build imported %i h ago', (hours, header) => {
    expect(viewOf(okOf([], {}, hours), NOW).build).toMatchObject(header);
  });

  it('S40 R29: an estimated resistance penalty is told when it is not the whole one', () => {
    const danger = okOf([]);
    const ageAt = (penaltyEstimate: number) =>
      viewOf({ ...danger, build: { ...danger.build, penaltyEstimate } }, NOW).build?.age;
    expect(ageAt(-40)).toBe('imported 3 h ago, resistance penalty -40% is an estimate');
    expect(ageAt(-60)).toBe('imported 3 h ago');
  });

  it('S40 R31: a build his ended login keeps old says so from its first hour, one that is imported anew does not', () => {
    const danger = okOf([], {}, 3);
    const withRefresh = (refresh: NonNullable<typeof danger.build.refresh>) =>
      viewOf({ ...danger, build: { ...danger.build, refresh } }, NOW).build;
    expect(withRefresh('login-ended')).toMatchObject({
      ...{ age: 'old build, imported 3 h ago, PoB2 login ended', isOld: true },
    });
    expect(withRefresh('login-unread')?.age).toBe(
      'old build, imported 3 h ago, PoB2 login not readable',
    );
    expect(withRefresh('press-import')?.age).toBe(
      'old build, imported 3 h ago, press Import in PoB2',
    );
    expect(withRefresh('older-pob')).toMatchObject({
      ...{ age: 'old build, imported 3 h ago, by an older Path of Building', isOld: true },
    });
    expect(withRefresh('another')).toMatchObject({
      age: 'imported 3 h ago, the character you play is being measured',
      isOld: true,
    });
    expect(withRefresh('running')).toMatchObject({ age: 'imported 3 h ago', isOld: false });
  });
});

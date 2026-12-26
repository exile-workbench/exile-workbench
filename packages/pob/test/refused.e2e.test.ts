// @layer e2e. S41 AC9, AC13, AC26, AC51: what `rank` and `try` say of a change the real PoB does not take, or takes in part.
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { withPob, type Opened } from './pob.testkit.ts';
import { plain } from './kinds-items.testkit.ts';
import { addGem, loaded, ranked, refusal, tried, wear } from './rank.testkit.ts';

const POB_MS = loadScaledMs(120_000);

const RING = plain('Iron Ring', '+60 to maximum Life');
const HALF_READ = plain('Iron Ring', 'Birds sing', '+60 to maximum Life');
const boss = (value: string) => ({ kind: 'config', option: 'enemyIsBoss', value }) as const;

const ofPoe2 = async (pob: Opened) => {
  const flameblast = await loaded(pob, 'p2-flameblast');
  const twoSets = await loaded(pob, 'p2-made-two-sets');
  return {
    flameblast: await ranked(pob, flameblast, {
      'a ring': [wear('Ring 1', RING)],
      'a ring PoB reads half': [wear('Ring 1', HALF_READ)],
      'a shield beside a staff': [wear('Weapon 2', plain('Oak Buckler'))],
      'a third ring': [wear('Ring 3', RING)],
      'a rune with no socket': [
        { kind: 'rune', slot: 'Amulet', socket: 1, rune: 'Greater Desert Rune' },
      ],
      'a sixth support': [addGem('Flameblast', 'Rapid Casting II')],
    }),
    alone: await refusal(pob, 'try', {
      build_id: flameblast,
      changes: [wear('Weapon 2', plain('Oak Buckler'))],
    }),
    fullList: await refusal(pob, 'rank', {
      build_id: flameblast,
      list: { list: 'supports', skill: 'Flameblast' },
    }),
    halfRead: await tried(pob, flameblast, [wear('Ring 1', HALF_READ)]),
    staffBesideQuiver: await ranked(pob, twoSets, {
      'a staff beside a quiver': [wear('Weapon 1', plain('Roaring Staff'))],
      'a staff with the quiver out': [
        { kind: 'empty', slot: 'Weapon 2' },
        wear('Weapon 1', plain('Roaring Staff')),
      ],
    }),
  };
};

const ofPoe1 = async (pob: Opened) => {
  const three = ['Bloodlust', 'Ruthless', 'Maim'].map((gem) => addGem('Ground Slam', gem));
  return {
    vortex: await ranked(pob, await loaded(pob, 'p1-vortex'), {
      'a ring PoB reads half': [
        wear('Ring 1', plain('Coral Ring', 'Birds sing', '+60 to maximum Life')),
      ],
      'a ring': [wear('Ring 1', plain('Coral Ring', '+60 to maximum Life'))],
      'a staff beside a shield': [wear('Weapon 1', plain('Maelstrom Staff'))],
    }),
    cospri: await ranked(pob, await loaded(pob, 'p1-cospri-coc'), {
      'a gem in a full helmet': [addGem('Summon Ice Golem', 'Precision')],
    }),
    stages: await ranked(pob, await loaded(pob, 'p1-rf-stages'), {
      'the sixth gem': three,
      'the seventh gem': [...three, addGem('Ground Slam', 'Brutality')],
    }),
  };
};

/** The engines load a Lua file that makes PoB lose the boss in the rebuild, with no word. */
const ofForgetfulPob = async (pob: Opened) => {
  const id = await loaded(pob, 'p2-made-two-sets');
  return {
    row: await ranked(pob, id, { 'a boss': [boss('Uber')], 'a ring': [wear('Ring 1', RING)] }),
    call: await refusal(pob, 'try', { build_id: id, changes: [boss('Uber')] }),
  };
};

describe('rank and try', () => {
  let poe2: Awaited<ReturnType<typeof ofPoe2>>;
  let poe1: Awaited<ReturnType<typeof ofPoe1>>;
  let forgetful: Awaited<ReturnType<typeof ofForgetfulPob>>;
  beforeAll(async () => {
    poe2 = await withPob(ofPoe2);
    poe1 = await withPob(ofPoe1);
    forgetful = await withPob(ofForgetfulPob, {
      added: [join(import.meta.dirname, 'forgetful-pob.lua')],
    });
  }, POB_MS);

  describe('a slot that cannot hold it', () => {
    it('is a refused row with the reason', () => {
      const { unmeasured, measured, counts } = poe2.flameblast;
      const told = (name: string): string => {
        const { status, reason } = unmeasured(name);
        return `${status} ${reason.code}: ${reason.message}`;
      };
      expect(told('a shield beside a staff')).toBe(
        'refused does-not-fit: Trial Piece, Oak Buckler (Buckler) does not go into the slot Weapon 2 beside Oblivion Pole, Roaring Staff',
      );
      expect(told('a third ring')).toBe(
        'refused does-not-fit: the character has no slot Ring 3 now: the passive or the item that gives it is missing',
      );
      expect(told('a rune with no socket')).toBe(
        'refused does-not-fit: Corruption Heart, Azure Amulet has no socket',
      );
      expect(measured('a ring').moved).not.toEqual([]);
      expect(counts).toMatchObject({ offered: 6, measured: 1, refused: 4, notModelled: 1 });
    });

    it('refuses the whole call of `try`', () => {
      expect(poe2.alone.code).toBe('does-not-fit');
      expect(poe2.alone.message).toContain('does not go into the slot Weapon 2');
    });

    it('takes the item once the change before it made room', () => {
      const { unmeasured, measured } = poe2.staffBesideQuiver;
      expect(unmeasured('a staff beside a quiver').reason.message).toContain(
        'empty Weapon 2 before it in the same list',
      );
      expect(measured('a staff with the quiver out').moved).not.toEqual([]);
    });

    it('is refused in PoE1 too, with the item that must go first', () => {
      const { code, message } = poe1.vortex.unmeasured('a staff beside a shield').reason;
      expect(code).toBe('does-not-fit');
      expect(message).toContain('empty Weapon 2 before it in the same list');
    });
  });

  describe('a line PoB does not read', () => {
    it('marks the line and the row not modelled, with no rank', () => {
      const { measured, placeOf, linesOf } = poe2.flameblast;
      const row = measured('a ring PoB reads half');
      expect(row).toMatchObject({ status: 'not-modelled', score: null });
      expect(row.notRead).toEqual(['Trial Piece, Iron Ring: Birds sing']);
      expect(placeOf('a ring PoB reads half')).toEqual({ part: 'not-modelled', rank: null });
      expect(placeOf('a ring').rank).toBe(1);
      expect(linesOf('a ring PoB reads half')).toContain(
        'not modelled, no rank; PoB counts this without: Trial Piece, Iron Ring: Birds sing',
      );
      // What it did read is measured all the same.
      expect(row.columns).toEqual(measured('a ring').columns);
      expect(poe2.halfRead.text).toContain('PoB counts this without:\n- Trial Piece, Iron Ring');
    });

    it('takes the rank in PoE1 too', () => {
      const { measured, placeOf } = poe1.vortex;
      expect(measured('a ring PoB reads half').notRead).toEqual([
        'Trial Piece, Coral Ring: Birds sing',
      ]);
      expect(placeOf('a ring PoB reads half')).toEqual({ part: 'not-modelled', rank: null });
    });
  });

  describe('a full group', () => {
    it("is refused by each game's rule", () => {
      expect(poe2.flameblast.unmeasured('a sixth support').reason).toEqual({
        code: 'group-full',
        message: 'the skill group 1 (Flameblast) is full: PoB counts 5 supports at most',
        hint: "name the one to take out in `replace` of the change and the new gem in `with` instead of `add`: Atziri's Impatience, Considered Casting, Dialla's Desire, Eternal Flame II, Xoph's Pyre",
      });
      expect(poe1.cospri.unmeasured('a gem in a full helmet').reason).toEqual({
        code: 'group-full',
        message:
          'the skill group 3 (Summon Ice Golem) is full: the item in Helmet has 4 sockets, 3 of them with gems of other groups',
        hint: 'name the one to take out in `replace` of the change and the new gem in `with` instead of `add`: Summon Ice Golem',
      });
    });

    it('refuses the list of supports with the argument that makes room', () => {
      expect(poe2.fullList.code).toBe('group-full');
      expect(poe2.fullList.hint).toMatch(
        /^name the one to take out in `list\.replace`: Atziri's Impatience, /u,
      );
    });

    it('in no slot takes six gems and says that no item holds it', () => {
      expect(poe1.stages.measured('the sixth gem').assumed).toContain(
        'no item holds the skill group 5 (Ground Slam), so 6 gems were taken as the most it can have',
      );
      expect(poe1.stages.unmeasured('the seventh gem').reason).toMatchObject({
        code: 'group-full',
        message:
          'the skill group 5 (Ground Slam) is full: no item holds it, and none could hold more than 6 gems',
      });
    });
  });

  describe('a change PoB does not hold', () => {
    it('is told as not taken, never as a zero', () => {
      const { row, call } = forgetful;
      expect(row.unmeasured('a boss')).toMatchObject({
        status: 'not-measured',
        reason: {
          code: 'not-applied',
          message: 'PoB did not keep the config option enemyIsBoss',
        },
        zero: null,
      });
      expect(row.counts).toMatchObject({ offered: 2, measured: 1, notMeasured: 1 });
      expect(row.linesOf('a boss')).toMatch(/^- a boss: not measured: PoB did not keep/u);
      expect(call.code).toBe('not-applied');
    });
  });
});

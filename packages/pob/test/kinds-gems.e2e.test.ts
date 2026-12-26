// @layer e2e. S41 R8, R2, R23: the kind `gem` and the list `supports` on a real PoB of each game, the corpus cases against their expected files.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import {
  add,
  answersOf,
  corpusDifferences,
  corpusQuestions,
  damageIn,
  movedBy,
  newWarnings,
  on,
  refusedIn,
  remove,
  replace,
  rowsIn,
  set,
  toldIn,
} from './kinds-gems.testkit.ts';

// One engine a game answers every question of this file: some sixty loads beside its start.
const ENGINE_MS = loadScaledMs(120_000);

describe('gems in PoE2', () => {
  const FLAME = 'p2-flameblast';
  const TWO_SETS = 'p2-made-two-sets';
  const OLD = 'Considered Casting';
  const answers = answersOf(
    { vendor: 'pob2', ms: ENGINE_MS },
    {
      ...corpusQuestions('pob2'),
      full: on(FLAME, add(1, 'Rapid Casting II')),
      'full, after one went': on(FLAME, remove(1, OLD), add(1, 'Rapid Casting II')),
      'full, switched off': on(FLAME, add(1, 'Rapid Casting II', { on: 'off' })),
      'left open': on(FLAME, replace(1, [OLD, 'Rapid Casting II'])),
      'one out': on(FLAME, remove(1, OLD)),
      'no such type': on(FLAME, replace(1, [OLD, 'Rage I'])),
      'one family': on(FLAME, replace(1, [OLD, 'Eternal Flame I'])),
      'there twice': on(FLAME, replace(1, [OLD, 'Eternal Flame II'])),
      'lineage twice': on(FLAME, replace(2, [OLD, "Dialla's Desire"])),
      'a skill for a support': on(FLAME, replace(1, [OLD, 'Spark'])),
      'the main skill out': on(FLAME, remove(1, 'Flameblast')),
      'a level too high': on(FLAME, set(1, 'Flameblast', { level: 41 })),
      'a support level too high': on(FLAME, replace(1, [OLD, 'Rapid Casting II'], { level: 2 })),
      'a level above the table': on(FLAME, set(1, 'Flameblast', { level: 22 })),
      'a granted gem': on(FLAME, remove(4, 'SkillGemUnleash')),
      'a support of a granted gem': on(FLAME, add(4, 'Rapid Casting II')),
      'a shared name': on(FLAME, replace(1, [OLD, 'SkillGemUnleashSupport'])),
      'set 2': on(TWO_SETS, add(2, 'Rage II')),
      'set 2, no such type': on(TWO_SETS, add(2, 'Pierce I')),
      'a meta gem': on(TWO_SETS, add(1, 'Cast on Critical')),
      'a line PoB does not read': on(TWO_SETS, add(1, 'Maim')),
    },
    {
      full: { build: FLAME, ask: { list: 'supports', group: 1 } },
      replace: { build: FLAME, ask: { list: 'supports', group: 1, replace: OLD } },
      'set 2': { build: TWO_SETS, ask: { list: 'supports', group: 2 } },
    },
  );

  it('every corpus case equals its expected file', () => {
    expect(Object.keys(corpusQuestions('pob2'))).toHaveLength(3);
    expect(corpusDifferences(answers, 'pob2')).toEqual([]);
  });

  it('a sixth support is refused with the five that are there, and goes in once one is out', () => {
    expect(refusedIn(answers, 'full')).toEqual({
      code: 'group-full',
      message: 'the skill group 1 (Flameblast) is full: PoB counts 5 supports at most',
      names: ["Atziri's Impatience", OLD, "Dialla's Desire", 'Eternal Flame II', "Xoph's Pyre"],
    });
    expect(damageIn(answers, 'full, after one went')).toBe(damageIn(answers, 'left open'));
  });

  it('a sixth support that is switched off takes no place and says so', () => {
    const told = toldIn(answers, 'full, switched off');
    expect(movedBy(told)).toEqual([]);
    expect(told.notes.assumed).toEqual(['Rapid Casting II is switched off: it counts for nothing']);
  });

  it('what the caller left open is written into the whole change', () => {
    expect(toldIn(answers, 'left open').changes).toEqual([
      {
        kind: 'gem',
        act: 'replace',
        group: 1,
        place: 3,
        gem: 'Metadata/Items/Gems/SkillGemConsideredCastingSupport',
        with: 'Metadata/Items/Gems/SkillGemRapidCastingSupportTwo',
        level: 1,
        quality: 0,
        on: 'on',
      },
    ]);
  });

  it('a support that fits no skill is named with the type it needs', () => {
    const { notes } = toldIn(answers, 'no such type');
    expect(notes.assumed).toEqual([
      'Rage I supports no skill of the skill group 1 (Flameblast): it needs a skill of the type (Melee and Damage)',
    ]);
    expect(notes.notRead).toEqual([]);
    expect(damageIn(answers, 'no such type')).toBe(damageIn(answers, 'one out'));
  });

  it('of two supports of one family PoB counts one, and the other is named', () => {
    expect(toldIn(answers, 'one family').notes.assumed).toEqual([
      'Eternal Flame I counts for nothing beside Eternal Flame II: PoB counts one of the two',
    ]);
    expect(damageIn(answers, 'one family')).toBe(damageIn(answers, 'one out'));
    expect(toldIn(answers, 'there twice').notes.assumed).toEqual([
      'Eternal Flame II counts for nothing beside the other one of its name: PoB counts one of the two',
    ]);
  });

  it('a lineage support a second time brings the warning of PoB', () => {
    expect(newWarnings(toldIn(answers, 'lineage twice'))).toEqual([
      "You have too many Dialla's Desire lineage support gems allocated. Max allowed is 1. Locations: Flameblast, Fireball",
    ]);
  });

  it('a skill gem in the place of a support is said to be one', () => {
    const { notes, after } = toldIn(answers, 'a skill for a support');
    expect(notes.assumed).toEqual([
      'Spark is a skill gem: it stands in the place of the support Considered Casting',
    ]);
    expect(after.facts.skillGroups[0]?.skills).toContain('Spark');
  });

  it('without the gem of the main skill there is none, and its supports are idle', () => {
    const { after, notes } = toldIn(answers, 'the main skill out');
    expect(after.facts.mainSkill).toBeNull();
    expect(notes.assumed).toEqual([
      'the skill group 1 has no active skill: its supports count for nothing',
    ]);
  });

  it('a level PoB has no numbers for is refused, never clamped', () => {
    expect(refusedIn(answers, 'a level too high')).toEqual({
      code: 'bad-arguments',
      message: 'Flameblast has the levels 1 to 40, not 41',
    });
    expect(refusedIn(answers, 'a support level too high').message).toBe(
      'Rapid Casting II has the levels 1 to 1, not 2',
    );
  });

  it('a level that items push above the table of PoB is said to count no more', () => {
    expect(toldIn(answers, 'a level above the table').notes.assumed).toEqual([
      'Flameblast counts at level 40 with what is added to it, the highest PoB has numbers for',
    ]);
  });

  it('the gem an item grants is no gem to change, a support beside it is one to add', () => {
    expect(refusedIn(answers, 'a granted gem')).toEqual({
      code: 'does-not-fit',
      message:
        'Unleash (Metadata/Items/Gems/SkillGemUnleash) is granted by Oblivion Pole, Roaring Staff, it is no gem to change',
    });
    const { after } = toldIn(answers, 'a support of a granted gem');
    expect(after.facts.skillGroups[3]?.gems.map(({ name }) => name)).toEqual([
      'Unleash',
      'Rapid Casting II',
    ]);
  });

  it('of two gems of one name the one with the id goes in', () => {
    const { after } = toldIn(answers, 'a shared name');
    expect(after.facts.skillGroups[0]?.gems[2]).toMatchObject({ name: 'Unleash', support: true });
  });

  it('a group of weapon set 2 is judged by its own skill', () => {
    const fits = toldIn(answers, 'set 2');
    expect(movedBy(fits)).not.toEqual([]);
    expect(fits.notes.assumed).toEqual([]);
    expect(toldIn(answers, 'set 2, no such type').notes.assumed).toEqual([
      'Pierce I supports no skill of the skill group 2 (Whirling Slash): it needs a skill of the type Projectile',
    ]);
  });

  it('a meta gem goes in as a skill and takes its spirit', () => {
    const told = toldIn(answers, 'a meta gem');
    expect(told.after.facts.mainSkill?.name).toBe('Lightning Arrow');
    expect(newWarnings(told)).toContain('Your unreserved Spirit is negative');
  });

  it('the lines of the new gem PoB does not read are named, those beside it are not', () => {
    const { notRead } = toldIn(answers, 'a line PoB does not read').notes;
    expect(notRead).toContainEqual({
      of: 'Maim',
      line: 'Supported Attacks always Maim on Hit',
    });
    expect([...new Set(notRead.map(({ of }) => of))]).toEqual(['Maim']);
  });

  it('the list of supports is refused for a full group, and whole with one to replace', () => {
    expect(answers.lists.get('full')).toMatchObject({ refused: { code: 'group-full' } });
    const { rows, note } = rowsIn(answers, 'replace');
    expect(note).toBeNull();
    expect(rows).toHaveLength(207);
    expect(rows.filter((row) => 'refused' in row)).toEqual([]);
    expect(rows.find(({ name }) => name === "Dialla's Desire")).toMatchObject({
      marks: ['lineage', 'in the group already'],
    });
    expect(rows.map(({ name }) => name)).not.toContain('Rage I');
    expect(rowsIn(answers, 'set 2').rows.map(({ name }) => name)).toContain('Rage II');
  });
});

describe('gems in PoE1', () => {
  const VORTEX = 'p1-vortex';
  const COSPRI = 'p1-cospri-coc';
  const PERFORATE = 'p1-perforate';
  const STAGES = 'p1-rf-stages';
  const SAVIOR = 'p1-dual-savior';
  const OLD = 'Hypothermia';
  const THREE = [add(5, 'Bloodlust'), add(5, 'Ruthless'), add(5, 'Maim')] as const;
  const answers = answersOf(
    { vendor: 'pob1', ms: ENGINE_MS },
    {
      ...corpusQuestions('pob1'),
      full: on(VORTEX, add(5, 'Bonechill')),
      'full, after one went': on(VORTEX, remove(5, OLD), add(5, 'Bonechill')),
      'switched on in a full group': on(PERFORATE, set(3, 'Blade Flurry', { on: 'on' })),
      'set while off': on(PERFORATE, set(3, 'Blade Flurry', { level: 20 })),
      'full by another group': on(COSPRI, add(3, 'Precision')),
      'no slot, up to six': on(STAGES, ...THREE),
      'no slot, a seventh': on(STAGES, ...THREE, add(5, 'Brutality')),
      'another set of skills before it': on(
        STAGES,
        { kind: 'sets', skills: 1 },
        remove(5, 'Lifetap'),
      ),
      'left open': on(VORTEX, replace(5, [OLD, 'Bonechill'])),
      off: on(VORTEX, set(5, OLD, { on: 'off' })),
      'no such type': on(VORTEX, replace(5, [OLD, 'Melee Physical Damage'])),
      'a skill for a support': on(VORTEX, replace(5, [OLD, 'Frostbolt'])),
      'the main skill out': on(VORTEX, remove(5, 'Vortex')),
      'a level too low': on(VORTEX, set(5, 'Vortex', { level: 0 })),
      'a quality too high': on(VORTEX, set(5, 'Vortex', { quality: 100 })),
      'not there': on(VORTEX, remove(5, 'Bonechill')),
      'awakened beside plain': on(VORTEX, replace(5, [OLD, 'Awakened Controlled Destruction'])),
      'plain beside awakened': on(
        COSPRI,
        replace(6, ['Awakened Greater Multiple Projectiles', 'Controlled Destruction']),
      ),
      'a trigger out': on(
        COSPRI,
        replace(5, ['Awakened Cast On Critical Strike', 'Faster Casting']),
      ),
      'a granted group': on(COSPRI, add(8, 'Faster Casting')),
      'a group that is off': on(SAVIOR, add(2, 'Melee Physical Damage')),
      'there three times': on('p1-summoner-import', remove(7, 'Raise Spectre')),
    },
    {
      full: { build: VORTEX, ask: { list: 'supports', group: 5 } },
      replace: { build: VORTEX, ask: { list: 'supports', group: 5, replace: OLD } },
      'a group that is off': { build: SAVIOR, ask: { list: 'supports', group: 2 } },
    },
  );

  it('every corpus case equals its expected file', () => {
    expect(Object.keys(corpusQuestions('pob1'))).toHaveLength(4);
    expect(corpusDifferences(answers, 'pob1')).toEqual([]);
  });

  it('a gem without a socket is refused with the supports of the group', () => {
    expect(refusedIn(answers, 'full')).toEqual({
      code: 'group-full',
      message: 'the skill group 5 (Vortex) is full: the item in Body Armour has 6 sockets',
      names: [OLD, 'Controlled Destruction', 'Swift Affliction', 'Efficacy', 'Concentrated Effect'],
    });
    expect(toldIn(answers, 'full, after one went').notes.assumed).toEqual([]);
    expect(refusedIn(answers, 'switched on in a full group').code).toBe('group-full');
  });

  it('the gems of the other groups of the slot take its sockets too', () => {
    expect(refusedIn(answers, 'full by another group')).toEqual({
      code: 'group-full',
      message:
        'the skill group 3 (Summon Ice Golem) is full: the item in Helmet has 4 sockets, 3 of them with gems of other groups',
      names: ['Summon Ice Golem'],
    });
  });

  it('a group in no slot takes six gems and says that no item holds it', () => {
    const { after, notes } = toldIn(answers, 'no slot, up to six');
    expect(after.facts.skillGroups[4]?.gems).toHaveLength(6);
    expect(notes.assumed).toContain(
      'no item holds the skill group 5 (Ground Slam), so 6 gems were taken as the most it can have',
    );
    expect(refusedIn(answers, 'no slot, a seventh').message).toBe(
      'the skill group 5 (Ground Slam) is full: no item holds it, and none could hold more than 6 gems',
    );
  });

  it('after another set of skills the position means a group of that set', () => {
    const group = toldIn(answers, 'another set of skills before it').after.facts.skillGroups[4];
    expect(group?.skills).toEqual(['Fire Trap']);
    expect(group?.gems.map(({ name }) => name)).not.toContain('Lifetap');
  });

  it('a gem in the place of another keeps its quality, as in the window of PoB', () => {
    expect(toldIn(answers, 'left open').changes).toMatchObject([
      { place: 1, level: 20, quality: 10, on: 'on' },
    ]);
  });

  it('a support that fits no skill is worth what an empty place is, and says why', () => {
    expect(toldIn(answers, 'no such type').notes.assumed).toEqual([
      'Melee Physical Damage supports no skill of the skill group 5 (Vortex): it needs a skill of the type Melee',
    ]);
    expect(damageIn(answers, 'no such type')).toBe(damageIn(answers, 'off'));
    expect(toldIn(answers, 'off').notes.assumed).toEqual([]);
  });

  it('a change of a gem that is off says that it counts for nothing', () => {
    const told = toldIn(answers, 'set while off');
    expect(movedBy(told)).toEqual([]);
    expect(told.notes.assumed).toEqual(['Blade Flurry is switched off: it counts for nothing']);
  });

  it('a skill gem before the main one takes its place, as PoB counts', () => {
    const { after, notes } = toldIn(answers, 'a skill for a support');
    expect(after.facts.mainSkill?.name).toBe('Frostbolt');
    expect(notes.assumed).toEqual([
      'Frostbolt is a skill gem: it stands in the place of the support Hypothermia',
    ]);
  });

  it('without the gem of the main skill there is none', () => {
    const { after, notes } = toldIn(answers, 'the main skill out');
    expect(after.facts.mainSkill).toBeNull();
    expect(notes.assumed).toEqual([
      'the skill group 5 has no active skill: its supports count for nothing',
    ]);
  });

  it('a level or a quality out of range and a gem that is not there are refused', () => {
    expect(refusedIn(answers, 'a level too low').message).toBe(
      'Vortex has the levels 1 to 40, not 0',
    );
    expect(refusedIn(answers, 'a quality too high').message).toBe(
      'the quality of a gem is a whole number from 0 to 99, not 100',
    );
    expect(refusedIn(answers, 'not there')).toMatchObject({
      code: 'unknown-gem',
      message: 'the skill group 5 (Vortex) holds no Bonechill',
    });
  });

  it('of an awakened support and the plain one the awakened counts, whichever came', () => {
    const idle =
      'Controlled Destruction counts for nothing beside Awakened Controlled Destruction: PoB counts one of the two';
    expect(toldIn(answers, 'awakened beside plain').notes.assumed).toEqual([idle]);
    expect(toldIn(answers, 'plain beside awakened').notes.assumed).toEqual([idle]);
  });

  it('a trigger that goes leaves the skill, which now counts as cast by hand', () => {
    const told = toldIn(answers, 'a trigger out');
    expect(told.after.facts.mainSkill?.name).toBe('Ice Spear');
    expect(movedBy(told)).not.toEqual([]);
    expect(told.notes.assumed).toEqual([]);
  });

  it('a group an item grants keeps no gem, and the refusal says where a support goes', () => {
    expect(refusedIn(answers, 'a granted group')).toEqual({
      code: 'does-not-fit',
      message:
        'the skill group 8 (Commandment of Frost) is granted by Agony Touch, Fingerless Silk Gloves, PoB keeps no gem beside it. A support in another group of Gloves supports it',
    });
  });

  it('a group that is switched off says so, and no support fits it', () => {
    const off = 'the skill group 2 (Dual Strike) is switched off';
    expect(toldIn(answers, 'a group that is off').notes.assumed).toContain(
      `${off}: its gems count for nothing`,
    );
    expect(rowsIn(answers, 'a group that is off')).toEqual({
      rows: [],
      note: `${off}: no support fits it`,
    });
  });

  it('of equal gems the first is meant, and a group of the other weapon set says what it is', () => {
    expect(toldIn(answers, 'there three times').notes.assumed).toEqual([
      'the skill group 7 (Raise Spectre, Raise Spectre, Raise Spectre) holds Raise Spectre 3 times: meant is the one in place 1, level 20, quality 0',
      'the skill group 7 (Raise Spectre, Raise Spectre) stands in the weapon set that is not in use: its gems count for nothing',
    ]);
  });

  it('the list of supports is refused for a full group, and whole with one to replace', () => {
    expect(answers.lists.get('full')).toMatchObject({ refused: { code: 'group-full' } });
    const { rows } = rowsIn(answers, 'replace');
    expect(rows).toHaveLength(95);
    expect(rows.filter((row) => 'refused' in row)).toEqual([]);
    expect(rows.map(({ name }) => name)).not.toContain('Melee Physical Damage');
  });
});

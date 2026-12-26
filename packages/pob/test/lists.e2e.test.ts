// @layer e2e. S41 AC21, AC38, AC39: each list by name against what PoB's own windows offer, and `rank` over them on the real PoB.
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Change, NamedList } from '../src/engine/protocol.ts';
import { withEngine, xmlOf, type Ask, type AskRaw } from './corpus.testkit.ts';
import { listed } from './kinds-items.testkit.ts';
import { withPob, type Opened } from './pob.testkit.ts';
import { corpusEnds, endsOf, loaded, rankedList, refusal, tried } from './rank.testkit.ts';

const GAME_MS = loadScaledMs(120_000);
const POB_LISTS = join(import.meta.dirname, 'pob-lists.lua');

const ANOINTS = { list: 'anoints', slot: 'Amulet', line: 1 } as const;
const passivesNear = (): NamedList => ({
  list: 'passives',
  within: 5,
  types: 'notables and keystones',
  weaponSet: 0,
});

/** What a row of a list puts in, by the id PoB knows it by. */
const idOf = (change: Change | undefined): string => {
  if (change?.kind === 'gem') {
    return change.act === 'replace' ? change.with : change.gem;
  }
  if (change?.kind === 'passive' && change.act === 'add') {
    return String(change.path.at(-1)?.id);
  }
  if (change?.kind === 'anoint') {
    return String(change.notable);
  }
  if (change?.kind === 'rune') {
    return change.rune;
  }
  if (change?.kind === 'item') {
    return change.text;
  }
  throw new Error(`no list makes a change of the kind ${String(change?.kind)}`);
};

const byText = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

type Compared = {
  readonly names: readonly string[];
  readonly ids: readonly string[];
  readonly pobIds: readonly string[];
};

const RowsSchema = z.object({
  value: z.object({ rows: z.array(z.object({ name: z.string() })) }),
});

type Asking = { readonly ask: Ask; readonly askRaw: AskRaw };

/** A list of the engine beside the same of PoB's window (pob-lists.lua), the ids of both in one order. */
const compared = async (
  { ask, askRaw }: Asking,
  build: string,
  [list, pob]: readonly [NamedList, Readonly<Record<string, unknown>>],
): Promise<Compared> => {
  const { rows, names } = await listed(ask, build, list);
  const answer = await askRaw({ op: 'list', xml: xmlOf(build), ask: pob });
  const pobRows = RowsSchema.parse(answer).value.rows;
  return {
    names,
    ids: rows.map((row) => idOf('changes' in row ? row.changes[0] : undefined)).toSorted(byText),
    pobIds: pobRows.map(({ name }) => name).toSorted(byText),
  };
};

const listsOfPoe2 = async (ask: Ask, askRaw: AskRaw) => {
  const both = { ask, askRaw };
  const [flameblast, twoSets] = ['p2-flameblast', 'p2-made-two-sets'] as const;
  const runes = { slot: 'Gloves', socket: 1 } as const;
  return {
    anoints: await compared(both, flameblast, [ANOINTS, { list: 'pob anoints' }]),
    supports: await compared(both, twoSets, [
      { list: 'supports', group: 1 },
      { list: 'pob supports', group: 1 },
    ]),
    passives: await compared(both, flameblast, [
      passivesNear(),
      { list: 'pob passives', within: 5 },
    ]),
    runes: await compared(both, flameblast, [
      { list: 'runes', ...runes },
      { list: 'pob runes', ...runes },
    ]),
    items: await compared(both, twoSets, [
      { list: 'items', slot: 'Ring 1' },
      { list: 'pob items', slot: 'Ring 1' },
    ]),
  };
};

const HYPOTHERMIA = 'Metadata/Items/Gems/SkillGemSupportHypothermia';

const listsOfPoe1 = async (ask: Ask, askRaw: AskRaw) => {
  const both = { ask, askRaw };
  const vortex = 'p1-vortex';
  return {
    anoints: await compared(both, vortex, [ANOINTS, { list: 'pob anoints' }]),
    supports: await compared(both, vortex, [
      { list: 'supports', group: 5, replace: HYPOTHERMIA },
      { list: 'pob supports', group: 5, out: HYPOTHERMIA },
    ]),
    passives: await compared(both, vortex, [passivesNear(), { list: 'pob passives', within: 5 }]),
    items: await compared(both, 'p1-spectre', [
      { list: 'items', slot: 'Belt' },
      { list: 'pob items', slot: 'Belt' },
    ]),
  };
};

type Lists = Readonly<Record<string, Compared>>;
const sizesOf = (lists: Lists): Readonly<Record<string, number>> =>
  Object.fromEntries(Object.entries(lists).map(([list, { ids }]) => [list, ids.length]));
const notSorted = (lists: Lists): readonly string[] =>
  Object.entries(lists).flatMap(([list, { names }]) =>
    names.every((name, at) => at === 0 || byText(names[at - 1] ?? '', name) <= 0) ? [] : [list],
  );
/** What stands in one of the two lists alone. */
const unlike = (lists: Lists): readonly string[] =>
  Object.entries(lists).flatMap(([list, { ids, pobIds }]) => [
    ...ids.filter((id) => !pobIds.includes(id)).map((id) => `${list}: PoB does not offer ${id}`),
    ...pobIds.filter((id) => !ids.includes(id)).map((id) => `${list}: only PoB offers ${id}`),
  ]);

const ranksOfPoe2 = async (pob: Opened) => {
  const flameblast = await loaded(pob, 'p2-flameblast');
  return {
    worn: await rankedList(pob, flameblast, { list: 'anoints' }),
    without: await tried(pob, flameblast, [{ kind: 'anoint', notable: null }]),
    newTree: await rankedList(pob, await loaded(pob, 'p2-made-two-sets'), { list: 'anoints' }),
    tooMany: await refusal(pob, 'rank', {
      build_id: flameblast,
      list: { list: 'passives', within: 5, small: true },
    }),
  };
};

const ranksOfPoe1 = async (pob: Opened) => {
  const vortex = await loaded(pob, 'p1-vortex');
  return {
    anoints: await rankedList(pob, vortex, { list: 'anoints' }),
    runes: await rankedList(pob, vortex, { list: 'runes', slot: 'Gloves', socket: 1 }),
  };
};

// The row that shows the worth of the worn anoint stands in no window of PoB.
const ONLY_OURS = ['anoints: PoB does not offer none'] as const;

describe('PoE2', () => {
  let lists: Awaited<ReturnType<typeof listsOfPoe2>>;
  let got: Awaited<ReturnType<typeof ranksOfPoe2>>;
  beforeAll(async () => {
    lists = await withEngine('pob2', listsOfPoe2, [POB_LISTS]);
    got = await withPob(ranksOfPoe2, {
      onlyRows: [
        ...['without the anoint', 'Gem Enthusiast', 'Exposed to the Inferno'],
        ...['Blur', 'Storm Swell', 'Endless Circuit', 'Exposed to the Storm', 'Pyromancer'],
      ],
    });
  }, GAME_MS);

  describe('each named list', () => {
    it("holds what PoB's own rule gives, sorted, and refuses above 1,500", () => {
      expect(unlike(lists)).toEqual(ONLY_OURS);
      expect(sizesOf(lists)).toEqual({
        anoints: 876,
        supports: 279,
        passives: 334,
        runes: 117,
        items: 2,
      });
      expect(notSorted(lists)).toEqual([]);
      expect(got.tooMany).toEqual({
        code: 'too-many',
        message:
          'The list passives holds 1626 rows, more than 1500: narrow it with `within`. Nothing was measured.',
        hint: 'a smaller `within` takes passives nearer to the tree alone, without `small` only notables and keystones are listed',
      });
    });
  });

  describe('anoints', () => {
    it('name the worn one and its worth', () => {
      const { worn, without } = got;
      const row = worn.measured('without the anoint');
      expect(row.marks).toEqual(['worn now: Gem Enthusiast']);
      expect(row.moved).toEqual(without.row.moved);
      // This build meets no condition of the worn one, so PoB counts nothing of it.
      expect(row.zero?.code).toBe('no-reason-found');
      expect(worn.linesOf('without the anoint')).toContain('Known of it: worn now: Gem Enthusiast');
      expect(worn.text).toContain('\nEach row replaces the anoint Gem Enthusiast\n');
      expect(worn.text).not.toContain('Left behind');
      expect(worn.measured('Gem Enthusiast').zero?.code).toBe('same-as-now');
      expect(endsOf(worn.measured('Exposed to the Inferno'))).toEqual(
        corpusEnds('p2-flameblast-what-if', 'anoint Exposed to the Inferno'),
      );
    });
  });

  describe('an anoint', () => {
    it('with a line PoB does not read is not modelled, and one behind a condition names it', () => {
      const { worn } = got;
      const line = '25% chance on Consuming a Shock on an Enemy to reapply it';
      const unread = worn.measured('Endless Circuit');
      expect(unread).toMatchObject({ status: 'not-modelled', score: null });
      expect(unread.notRead).toEqual([`Endless Circuit: ${line}`]);
      expect(worn.placeOf('Endless Circuit')).toEqual({ part: 'not-modelled', rank: null });
      const { zero } = worn.measured('Exposed to the Storm');
      expect(zero?.code).toBe('condition-off');
      expect(zero?.text).toContain('counts only under a condition: the enemy: Has Exposure');
      // A part of this one counts, the other waits.
      expect(worn.measured('Pyromancer').moved).not.toEqual([]);
      expect(worn.linesOf('Pyromancer')).toContain(
        'Behind a condition: Ignited ("10% increased Cast Speed while Ignited" of Pyromancer)',
      );
    });
  });

  describe('the tree of 1.0', () => {
    it('has its recipes since b1086f9ec, so nothing is marked as known in an older one', () => {
      const { newTree } = got;
      expect(newTree.note).toBeNull();
      expect(newTree.measured('Storm Swell').marks).toEqual([]);
    });
  });
});

describe('PoE1', () => {
  let lists: Awaited<ReturnType<typeof listsOfPoe1>>;
  let got: Awaited<ReturnType<typeof ranksOfPoe1>>;
  beforeAll(async () => {
    lists = await withEngine('pob1', listsOfPoe1, [POB_LISTS]);
    got = await withPob(ranksOfPoe1, {
      onlyRows: ['without the anoint', 'Prodigal Perfection', 'Sentinel'],
    });
  }, GAME_MS);

  it("each named list holds what PoB's own rule gives, sorted", () => {
    expect(unlike(lists)).toEqual(ONLY_OURS);
    expect(sizesOf(lists)).toEqual({ anoints: 396, supports: 95, passives: 152, items: 6 });
    expect(notSorted(lists)).toEqual([]);
  });

  it('anoints name the worn one, its worth, and one that equals the corpus', () => {
    const { anoints } = got;
    const row = anoints.measured('without the anoint');
    expect(row.marks).toEqual(['worn now: Prodigal Perfection']);
    expect(row.moved).not.toEqual([]);
    expect(endsOf(anoints.measured('Sentinel'))).toEqual(
      corpusEnds('p1-vortex-what-if', 'anoint Sentinel'),
    );
  });

  it('runes are an empty list that says why', () => {
    expect(got.runes.rows).toEqual([]);
    expect(got.runes.text).toContain('Nothing to rank: Path of Exile 1 has no runes');
  });
});

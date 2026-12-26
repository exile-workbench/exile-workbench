// @layer e2e. S41 AC6, R14: what breaks stands before any number that rose, one candidate a break, through `rank` and `try` on the real PoB.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { plain } from './kinds-items.testkit.ts';
import { withPob, type Opened } from './pob.testkit.ts';
import { loaded, ranked, swapGem, tried, wear, type Ranked } from './rank.testkit.ts';

const POB_MS = loadScaledMs(120_000);

const asked = async (pob: Opened) => {
  const id = await loaded(pob, 'p2-flameblast');
  return {
    rows: await ranked(pob, id, {
      'a lineage support twice': [swapGem('Fireball', 'Considered Casting', "Dialla's Desire")],
      'no ring': [{ kind: 'empty', slot: 'Ring 1' }],
      'no amulet': [{ kind: 'empty', slot: 'Amulet' }],
      'a level too high': [wear('Ring 1', plain('Prismatic Ring', 'LevelReq: 100'))],
      'the main skill out': [{ kind: 'gem', skill: 'Flameblast', remove: 'Flameblast' }],
      'a ring with life': [wear('Ring 1', plain('Iron Ring', '+200 to maximum Life'))],
    }),
    alone: await tried(pob, id, [swapGem('Fireball', 'Considered Casting', "Dialla's Desire")]),
  };
};

const breaksOf = ({ rows }: Ranked): Readonly<Record<string, readonly string[]>> =>
  Object.fromEntries(
    rows.map(({ name, losses }) => [
      name,
      losses.filter(({ breaks }) => breaks).map(({ kind, what }) => `${kind}: ${what}`),
    ]),
  );

describe('what breaks', () => {
  let got: Awaited<ReturnType<typeof asked>>;
  beforeAll(async () => {
    got = await withPob(asked);
  }, POB_MS);

  it('is named by its kind', () => {
    expect(breaksOf(got.rows)).toEqual({
      'a lineage support twice': ["limit: more lineage supports than allowed of Dialla's Desire"],
      'a level too high': [
        'requirement: cannot be worn now: Trial Piece, Prismatic Ring asks for level 100',
      ],
      'the main skill out': ['skill: No skill is left, the main skill was'],
      'no ring': [],
      'no amulet': [],
      'a ring with life': [],
    });
  });

  it('stands before any number that rose', () => {
    const { text } = got.alone;
    expect(text).toMatch(/^This change BREAKS the build: /u);
    const [breaks, better] = [text.indexOf('\nBreaks:'), text.indexOf('\nBetter:')];
    expect(breaks).toBeGreaterThan(0);
    expect(better === -1 || better > breaks).toBe(true);
  });
});

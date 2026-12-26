// @layer unit. The item filters door's preset rows give each source line of a pseudo total a row of its own, read
// door-only; the price read of the same rows is unchanged.
import { describe, expect, it } from 'vitest';
import { presetRowsWithPseudoSources } from './pseudo-source-rows.ts';
import { ee2StatsOf, presetRowsOf, selectRung0Stats } from './stat-selection.ts';

const source = (ref: string, id: string, value: number) => ({
  modifier: { info: { type: 'explicit' } },
  stat: {
    stat: { ref, trade: { ids: { explicit: [`explicit.${id}`], implicit: [`implicit.${id}`] } } },
    roll: { value },
  },
});

const row = (over: Readonly<Record<string, unknown>>) => ({
  tradeId: ['explicit.stat_1'],
  statRef: 'x',
  text: 'x',
  tag: 'explicit',
  sources: [{ modifier: { info: {} } }],
  disabled: true,
  ...over,
});

const pseudo = (id: string, ref: string, sources: readonly unknown[]) =>
  row({
    tag: 'pseudo',
    hidden: 'filters.hide_const_roll',
    tradeId: [`pseudo.${id}`],
    statRef: ref,
    sources,
  });

const life = source('# to maximum Life', 'stat_life', 59);
const strength = source('# to Strength', 'stat_str', 39);

const RAW = [
  pseudo('life', 'L', [life, strength]),
  pseudo('str', 'S', [strength]),
  row({
    tag: 'pseudo',
    tradeId: ['pseudo.shown'],
    statRef: 'R',
    roll: { min: 21, value: 21, dp: false },
    sources: [source('# res', 'stat_res', 9), source('# cold', 'stat_cold', 12)],
  }),
  pseudo('dex', 'D', [source('# to Dex', 'stat_dex', 7)]),
  row({ tradeId: ['explicit.stat_dex'], statRef: '# to Dex' }),
] as const;

const sourceRow = (ref: string, id: string, value: number) => ({
  stat: {
    tradeIds: [`explicit.${id}`],
    text: ref,
    statRef: ref,
    tag: 'explicit',
    roll: { min: null, max: null, dp: false, tradeInvert: false, goodness: null },
    option: null,
    sourceTiers: [null],
    sourceNames: [null],
    hidden: false,
    disabled: false,
  },
  hidden: 'filters.hide_const_roll',
  value,
});

describe('pseudo source rows', () => {
  it("a hidden pseudo total gives each source stat its own row, the source's trade id of its mod type, once; an id a row has gives none", () => {
    const rows = presetRowsWithPseudoSources(RAW);
    if (!rows.ok) {
      throw new Error(rows.error);
    }
    expect(rows.value.map((r) => r.stat.statRef)).toEqual([
      'L',
      '# to maximum Life',
      '# to Strength',
      'S',
      'R',
      '# res',
      '# cold',
      'D',
      '# to Dex',
    ]);
    expect(rows.value[1]).toEqual(sourceRow('# to maximum Life', 'stat_life', 59));
    expect(rows.value[2]).toEqual(sourceRow('# to Strength', 'stat_str', 39));
  });

  // Another line can fill the total: each of its lines is asked for at its own roll.
  it('a shown total gives each source its row too, bounded by the roll of its line', () => {
    const rows = presetRowsWithPseudoSources(RAW);

    expect(
      rows.ok
        ? rows.value.map(({ stat, hidden, value }) => [stat.statRef, stat.roll?.min, value, hidden])
        : rows.error,
    ).toEqual(
      expect.arrayContaining([
        ['# res', 9, 9, null],
        ['# cold', 12, 12, null],
      ]),
    );
  });

  it('the preset rows alone (presetRowsOf) and the price selection of the same rows take no source row', () => {
    const parsed = ee2StatsOf(RAW);
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }
    expect(presetRowsOf(parsed.value).map((r) => r.stat.statRef)).toEqual([
      'L',
      'S',
      'R',
      'D',
      '# to Dex',
    ]);
    expect(selectRung0Stats(parsed.value).map((s) => s.statRef)).toEqual(['R', '# to Dex']);
  });

  it("a hidden pseudo's source of another shape is the door's error, while the price read of the same rows still parses", () => {
    const odd = [
      pseudo('life', 'L', [
        { modifier: { info: { type: 'explicit' } }, stat: { stat: { ref: 7 } } },
      ]),
    ];
    expect(presetRowsWithPseudoSources(odd)).toEqual({
      ok: false,
      error: 'ee2 preset: a pseudo total source has an unknown shape',
    });
    expect(ee2StatsOf(odd).ok).toBe(true);
  });
});

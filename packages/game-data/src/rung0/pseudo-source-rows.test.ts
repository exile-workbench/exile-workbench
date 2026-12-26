// @layer unit. The item filters door's PoE2 preset rows give each source line of a hidden pseudo total a row
// of its own, read door-only; the price read of the same rows and the PoE1 rows (presetRowsOf) are unchanged.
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
    sources: [source('# res', 'stat_res', 9)],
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
    roll: null,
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
  it("a hidden pseudo total gives each source stat its own row, the source's trade id of its mod type, once; a shown total and an id a row has give none", () => {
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
      'D',
      '# to Dex',
    ]);
    expect(rows.value[1]).toEqual(sourceRow('# to maximum Life', 'stat_life', 59));
    expect(rows.value[2]).toEqual(sourceRow('# to Strength', 'stat_str', 39));
  });

  it('the PoE1 rows (presetRowsOf) and the price selection of the same rows take no source row', () => {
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

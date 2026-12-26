// @layer unit. S21 R24, R26, R27, R28, R34: the shown block (the provisional's while running), the market strip's cells,
// the steps' toggle and rows, and the progress line with its countdown on the renderer's clock.
import {
  CurrencyIdSchema,
  type PriceProgress,
  type PriceStep,
  type Shown,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { PriceReply } from '../panel-state.ts';
import { answerOf, shownOf, VIEW_LABELS } from './model.ts';
import { progressLineOf } from './progress.ts';
import { stepRowsOf, stepsToggleText } from './steps.ts';
import { stripOf } from './strip.ts';
import { daysOf } from './units.ts';

const unitName = (unit: string): string => `<${unit}>`;

const PROGRESS = {
  ask: '0123456789abcdef',
  phase: 'searching',
  search: { n: 2, of: 5 },
  wait: { family: 'search', ms: 32_000 },
  provisional: { unit: 'exalted', price: 3, band: null, info: null },
} as const satisfies PriceProgress;

const step = (over: Partial<PriceStep>): PriceStep => ({
  index: 0,
  kind: 'search',
  mods: null,
  total: null,
  dropped: null,
  softened: null,
  factor: null,
  verdict: null,
  ...over,
});

describe('view model', () => {
  it('the shown block is the provisional while running with no answer and none otherwise, and a non-200 or unparsed reply holds no answer', () => {
    const refused: PriceReply = { kind: 'answer', httpStatus: 503, text: '{}' };
    const broken: PriceReply = { kind: 'answer', httpStatus: 200, text: 'not json' };

    expect(shownOf('running', null, PROGRESS)).toEqual(PROGRESS.provisional);
    expect(shownOf('refused', null, PROGRESS)).toBeNull();
    expect(shownOf('running', null, null)).toBeNull();
    expect([answerOf(null), answerOf(refused), answerOf(broken)]).toEqual([null, null, null]);
    expect(VIEW_LABELS.running).toBe('pricing…');
  });

  it('the strip draws asks in the shown unit, the similar items, and those left out only above 0, nothing without a market', () => {
    const shown: Pick<Shown, 'unit' | 'market'> = {
      unit: 'exalted',
      market: { asks: 4.5, comparables: 12, outliers: 2, own: 0 },
    };

    expect(
      stripOf(shown, unitName).map((cell) => [
        cell.cls,
        cell.parts.map((p) => (p.label ? `[${p.text}]` : p.text)).join(' '),
        cell.title,
      ]),
    ).toEqual([
      [
        'ew-strip-asks',
        '[market asks] 4.5 <exalted>',
        'what sellers ask once the few cheapest listings are gone; information only, never the headline',
      ],
      ['ew-strip-comparables', '12 [similar items]', null],
      ['ew-strip-outliers', '2 [odd prices left out]', null],
    ]);
    expect(
      stripOf(
        { unit: 'chaos', market: { asks: null, comparables: 1, outliers: 0, own: 3 } },
        unitName,
      ).map((c) => c.cls),
    ).toEqual(['ew-strip-comparables', 'ew-strip-own']);
    expect(stripOf({ unit: 'chaos' }, unitName)).toEqual([]);
  });

  it('the steps toggle counts the steps and each row reads its number, kind, dropped mods, total and verdict', () => {
    const steps = [
      step({ kind: 'search', total: 12 }),
      step({ index: 1, kind: 'drop', dropped: ['+# to Life', '#% Rarity'], verdict: 'thin' }),
    ];

    expect([stepsToggleText(steps.slice(0, 1)), stepsToggleText(steps)]).toEqual([
      '1 search step',
      '2 search steps',
    ]);
    expect(stepRowsOf(steps)).toEqual([
      { n: '1', kind: 'search', dropped: null, total: '12 listed', verdict: null },
      { n: '2', kind: 'drop', dropped: '−+# to Life, #% Rarity', total: null, verdict: 'thin' },
    ]);
    const sweep = step({
      index: 2,
      kind: 'currency-sweep',
      total: 40,
      currency: CurrencyIdSchema.parse('exalted'),
    });
    expect(stepRowsOf([sweep])[0]).toMatchObject({
      kind: 'currency-sweep exalted',
      total: '40 listed',
    });
  });

  it('the progress line reads step n of of and the wait rounded up from the time left on the renderer clock, with no number once it ran out', () => {
    const at = 1_000_000;

    expect(progressLineOf(PROGRESS, at, at)).toEqual({
      search: 'step 2 of 5',
      wait: 'waiting for trade limit 32 s',
    });
    expect(progressLineOf(PROGRESS, at, at + 1).wait).toBe('waiting for trade limit 32 s');
    expect(progressLineOf(PROGRESS, at, at + 31_001).wait).toBe('waiting for trade limit 1 s');
    expect(progressLineOf(PROGRESS, at, at + 32_000).wait).toBe('waiting for trade limit');
    expect(progressLineOf({ ...PROGRESS, search: null, wait: null }, at, at)).toEqual({
      search: null,
      wait: null,
    });
    expect([2.5, 2.4, -2.5, 0].map(daysOf)).toEqual([3, 2, -3, 0]);
  });
});

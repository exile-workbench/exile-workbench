// @layer unit. S4 R7, R25, R29, R32, R38, R39, R40: the warning lines, pinned as the spec writes them, in the
// old door's order (the unid line first, the answer's lines after).
import { ChaosSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { NO_MARKET_WARNING } from '../walk/tail.ts';
import {
  fetchFailedWarning,
  floorWarning,
  fracturedWarning,
  liquidityUnreadableWarning,
  lowerRollsWarning,
  runWarnings,
  tierFallbackWarning,
  tooFewWarning,
  UNID_WARNING,
} from './warnings.ts';

const THIN = 'too few identical items: other players list 2 with every modifier of yours';
const STALE = 'no fresh asks: none listed or repriced in the last 2 days';
const UNPRICED =
  'listings left out because poe.ninja has no rate for their currency: 1, in mirror (1)';
const TIER = 'other players list 3 with these properties, not enough for a price';

const parts = {
  unidentified: false,
  status: 'ok',
  finishWarnings: [],
  info: null,
  pageWarnings: [],
  fetchFailures: 0,
  tierFallback: null,
  comparables: 10,
  floorLabels: null,
} as const;

const FLOOR_LABELS = ['text of cold (enchant)', 'text of fire'] as const;

describe('warnings', () => {
  it("pins R7's unid line, R40's failed-fetch line and R39's two tier-fallback prefixes as the spec writes them", () => {
    expect(UNID_WARNING).toBe(
      'compared with unidentified copies only: the identified item trades at a different price',
    );
    expect(fetchFailedWarning(2)).toBe('2 pages of listings could not be read and are left out');
    expect(tierFallbackWarning(TIER, 'ok')).toBe(`waystone priced by its tier: ${TIER}`);
    expect(tierFallbackWarning(TIER, 'insufficient_data')).toBe(
      `waystone priced by its tier: ${TIER}`,
    );
    expect(tierFallbackWarning(TIER, 'no-market')).toBe(
      `waystone searched by its tier too: ${TIER}`,
    );
  });

  it('a priced run lists unid, tier fallback, each withheld reason (thin before stale), failed fetches and the unpriced line, in that order', () => {
    const info = {
      low: ChaosSchema.parse(100),
      high: ChaosSchema.parse(120),
      reason: `${THIN}; ${STALE}`,
    };
    expect(
      runWarnings({
        ...parts,
        unidentified: true,
        status: 'insufficient_data',
        info,
        pageWarnings: [UNPRICED],
        fetchFailures: 1,
        tierFallback: TIER,
      }),
    ).toStrictEqual([
      UNID_WARNING,
      `waystone priced by its tier: ${TIER}`,
      THIN,
      STALE,
      '1 page of listings could not be read and is left out',
      UNPRICED,
    ]);
  });

  it('a price over lower rolls of a small whole line names the line and what it was searched from, an empty market does not', () => {
    const lowerRolls = [
      { text: '+2 to Level of all Comet Skills', min: 1 },
      { text: '+3 to Level of all Spell Skills', min: null },
    ];
    const line =
      'compared with lower rolls too, items with your roll can cost far more: +2 to Level of all Comet Skills from 1, +3 to Level of all Spell Skills at any roll';
    expect(lowerRollsWarning(lowerRolls)).toBe(line);
    expect(runWarnings({ ...parts, lowerRolls })).toStrictEqual([line]);
    expect(
      runWarnings({
        ...parts,
        status: 'no-market',
        finishWarnings: [NO_MARKET_WARNING],
        lowerRolls,
      }),
    ).toStrictEqual([NO_MARKET_WARNING]);
  });

  it('a thin or empty market names the fractured line it was searched by, a priced one and a floor do not', () => {
    const fractured = ['+38% to Fire Resistance'];
    const line = 'only items with the fractured line were compared: +38% to Fire Resistance';
    expect(fracturedWarning(fractured)).toBe(line);
    expect(
      runWarnings({
        ...parts,
        status: 'no-market',
        finishWarnings: [NO_MARKET_WARNING],
        fractured,
      }),
    ).toStrictEqual([NO_MARKET_WARNING, line]);
    const thin = { ...parts, status: 'insufficient_data', comparables: 2, fractured } as const;
    expect(runWarnings(thin)).toStrictEqual([tooFewWarning(2), line]);
    expect(runWarnings({ ...thin, floorLabels: FLOOR_LABELS })).toStrictEqual([
      floorWarning(FLOOR_LABELS),
    ]);
    expect(runWarnings({ ...parts, fractured })).toStrictEqual([]);
  });

  it('S13 R23: an unreadable liquidity read adds its line right after the unid line on every status', () => {
    const line =
      'saved sales data could not be read (store.read): which modifiers matter most is a general guess';
    expect(liquidityUnreadableWarning('store.read')).toBe(line);
    expect(
      runWarnings({ ...parts, unidentified: true, liquidityError: 'store.read' }),
    ).toStrictEqual([UNID_WARNING, line]);
    expect(
      runWarnings({
        ...parts,
        status: 'no-market',
        finishWarnings: [NO_MARKET_WARNING],
        liquidityError: 'store.read',
      }),
    ).toStrictEqual([line, NO_MARKET_WARNING]);
    expect(runWarnings({ ...parts, liquidityError: null })).toStrictEqual([]);
  });

  it("a no-market run lists unid, finish's lines, the tier line searched too and failed fetches; a page line or info never shows", () => {
    expect(
      runWarnings({
        ...parts,
        unidentified: true,
        status: 'no-market',
        finishWarnings: [NO_MARKET_WARNING],
        pageWarnings: [UNPRICED],
        fetchFailures: 2,
        tierFallback: TIER,
      }),
    ).toStrictEqual([
      UNID_WARNING,
      NO_MARKET_WARNING,
      `waystone searched by its tier too: ${TIER}`,
      '2 pages of listings could not be read and are left out',
    ]);
  });

  it("pins R27's too-few line (ask for 1, asks otherwise) and R33's identity floor line as the user wrote them", () => {
    expect(tooFewWarning(1)).toBe('too few similar items: 1 for sale, a price needs at least 5');
    expect(tooFewWarning(0)).toBe('too few similar items: 0 for sale, a price needs at least 5');
    expect(tooFewWarning(4)).toBe('too few similar items: 4 for sale, a price needs at least 5');
    expect(floorWarning(FLOOR_LABELS)).toBe(
      'compared without text of cold (enchant), text of fire: the range is information, not a price',
    );
  });

  it('an insufficient_data run under MIN_COMPARABLES with no withheld reason names the too-few line after the tier line', () => {
    expect(
      runWarnings({
        ...parts,
        status: 'insufficient_data',
        comparables: 2,
        fetchFailures: 1,
        tierFallback: TIER,
      }),
    ).toStrictEqual([
      `waystone priced by its tier: ${TIER}`,
      'too few similar items: 2 for sale, a price needs at least 5',
      '1 page of listings could not be read and is left out',
    ]);
  });

  it('a floor run names the floor line only, even under MIN_COMPARABLES', () => {
    expect(
      runWarnings({
        ...parts,
        status: 'insufficient_data',
        comparables: 0,
        floorLabels: FLOOR_LABELS,
      }),
    ).toStrictEqual([
      'compared without text of cold (enchant), text of fire: the range is information, not a price',
    ]);
  });

  it('a stale or thin run keeps its own reason and gets no too-few or floor line; an ok run gets neither', () => {
    const info = { low: ChaosSchema.parse(100), high: ChaosSchema.parse(120), reason: STALE };
    expect(
      runWarnings({
        ...parts,
        status: 'insufficient_data',
        info,
        comparables: 2,
        floorLabels: FLOOR_LABELS,
      }),
    ).toStrictEqual([STALE]);
    expect(runWarnings({ ...parts, comparables: 2, floorLabels: FLOOR_LABELS })).toStrictEqual([]);
  });

  it('an identified ok run with nothing to say has no warning', () => {
    expect(runWarnings(parts)).toStrictEqual([]);
  });
});

// @layer unit. S31 R5: the wealth chart's geometry: x by time, a break at a gap or an unknown total, a line and no area.
import { describe, expect, it } from 'vitest';
import type { ChartPoint } from './stash-view.ts';
import { wealthGeometry } from './wealth-geometry.ts';

const BOX = { w: 100, h: 50 } as const;
const MIN = 60_000;
const at = (minutes: number, chaos: number | null): ChartPoint => ({
  takenAtMs: minutes * MIN,
  chaos,
});

describe('wealth geometry', () => {
  it('x follows the time, not the index, and the line spans the known totals', () => {
    const geometry = wealthGeometry([at(0, 10), at(5, 20), at(20, 30)], BOX);
    expect(geometry).toEqual({ runs: ['M0 50 L25 25 L100 0'], xs: [0, 25, 100] });
  });

  it('a gap longer than 3 walk intervals breaks the line, one of exactly 3 does not, and a lone point is a dot', () => {
    const geometry = wealthGeometry([at(0, 10), at(30, 20), at(61, 30), at(200, 10)], BOX);
    expect(geometry?.runs).toEqual(['M0 50 L15 25', 'M30.5 0 Z', 'M100 50 Z']);
  });

  it('an unknown total breaks the line and one known point draws no chart', () => {
    expect(wealthGeometry([at(0, 5), at(10, null), at(20, 5)], BOX)?.runs).toEqual([
      'M0 25 Z',
      'M100 25 Z',
    ]);
    expect(wealthGeometry([at(0, 5)], BOX)).toBeNull();
    expect(wealthGeometry([], BOX)).toBeNull();
  });
});

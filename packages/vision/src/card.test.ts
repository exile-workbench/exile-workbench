// @layer unit. PoE1's glass: the card under the cursor and the two agreeing lines a name needs.
import { describe, expect, it } from 'vitest';
import type { Screen } from './card.ts';
import { decideScreen } from './decide.ts';
import { createNameIndex } from './name-index.ts';
import type { ScreenLine } from './screen-lines.ts';
import { lineAt, poe1Names } from './vision.testkit.ts';

const X = 1000;
const INDEX = { names: poe1Names() } as const;

const reasonOf = (decision: Exclude<ReturnType<typeof decideScreen>, { kind: 'item' }>): string =>
  decision.kind === 'not-sure' ? decision.reason : decision.kind;

const decide = (
  lines: readonly ScreenLine[],
  cursor: Screen['cursor'] = { x: X, y: 320 },
  height = 1440,
) => {
  const screen = { lines, panel: [], bands: [], cursor, height };
  const decision = decideScreen('poe1', screen, createNameIndex(INDEX.names));
  return decision.kind === 'item'
    ? [decision.entry.names[0]?.name, decision.base]
    : reasonOf(decision);
};

const unique = (name: ScreenLine, base = 'STILETTO', x = X): readonly ScreenLine[] => [
  lineAt('CURIO DISPLAY', x, 200),
  name,
  lineAt(base, x, 300),
];

const currency = (name: string, x = X): readonly ScreenLine[] => [
  lineAt('FORBIDDEN RELIQUARY', x, 200),
  lineAt(name, x, 260),
  lineAt('STACK SIZE: 20/20', x, 310),
];

describe('a unique on glass', () => {
  it('is its name over one of its own bases, the base named as the data names it (AC4)', () => {
    expect(decide(unique(lineAt('REPLICA BLOODPLAY', X, 260)))).toEqual([
      'Replica Bloodplay',
      'Stiletto',
    ]);
    expect(decide(unique(lineAt('REPLICA BLOODPLAY', X, 260), 'SUPERIOR STILETTO'))).toEqual([
      'Replica Bloodplay',
      'Stiletto',
    ]);
  });

  it('is `name-cut` when `Replica` was lost: the rest is a unique of the same base, off the axis (AC4)', () => {
    for (const off of [15, 45, 59]) {
      expect(decide(unique(lineAt('BLOODPLAY', X + off, 260)))).toBe('name-cut');
    }
    // Where it stands on the axis it is the ordinary unique.
    expect(decide(unique(lineAt('BLOODPLAY', X, 260)))).toEqual(['Bloodplay', 'Stiletto']);
  });

  it('is refused over another base and with no line under it (AC4)', () => {
    const name = lineAt('REPLICA BLOODPLAY', X, 260);

    expect(decide(unique(name, 'GOLD AMULET'))).toBe('base-differs');
    expect(decide(unique(name).slice(0, 2))).toBe('base-differs');
  });

  it('is found with no readable header by its name and its base', () => {
    const [, ...headless] = unique(lineAt('REPLICA BLOODPLAY', X, 260));

    expect(decide(headless)).toEqual(['Replica Bloodplay', 'Stiletto']);
  });
});

describe('currency on glass', () => {
  it('is an accepted name with a stack line', () => {
    expect(decide(currency('ORB OF FUSING'))).toEqual(['Orb of Fusing', null]);
  });

  it('is `name-cut` when `Tainted` was lost, with and without a header', () => {
    const [header, , stack] = currency('');
    if (header === undefined || stack === undefined) {
      throw new Error('three lines');
    }

    for (const off of [26, 45, 59]) {
      expect(decide([header, lineAt('CHAOS ORB', X + off, 260), stack])).toBe('name-cut');
    }
    expect(decide([lineAt('CHAOS ORB', X + 40, 260), stack])).toBe('name-cut');
  });

  it('is `not-known` when the data has no such name', () => {
    expect(decide(currency('ORB OF NOWHERE'))).toBe('not-known');
  });

  it('is `name-hidden` when the first line stands too far under the header', () => {
    expect(decide([lineAt('CURIO DISPLAY', X, 200), lineAt('STACK SIZE: 1/20', X, 320)])).toBe(
      'name-hidden',
    );
  });
});

describe('a rare on glass', () => {
  it('is `rare-or-magic` by its base under an unknown name (AC6)', () => {
    expect(decide(unique(lineAt('KRAKEN BLAST', X, 260), 'BOOM MACE'))).toBe('rare-or-magic');
  });

  it('is `rare-or-magic` by a base name with no stack line', () => {
    expect(decide(unique(lineAt('BOOM MACE', X, 260), 'ITEM LEVEL 84'))).toBe('rare-or-magic');
  });
});

describe('the card under the cursor (AC5)', () => {
  const two = [...currency('ORB OF FUSING', 600), ...currency('CHAOS ORB', 1400)];

  it('is the one that holds the cursor', () => {
    expect(decide(two, { x: 620, y: 300 })).toEqual(['Orb of Fusing', null]);
    expect(decide(two, { x: 1380, y: 300 })).toEqual(['Chaos Orb', null]);
  });

  it('is none between and below them', () => {
    expect(decide(two, { x: 1000, y: 300 })).toBe('no-card');
    expect(decide(two, { x: 600, y: 900 })).toBe('no-card');
  });

  it('is refused when both hold it', () => {
    const near = [...currency('ORB OF FUSING', 900), ...currency('CHAOS ORB', 1060)];

    expect(decide(near, { x: 980, y: 300 })).toBe('two-cards');
  });

  it('reaches as far as the display of a smaller window', () => {
    const half = currency('ORB OF FUSING').map(({ text, x, y, w, h }) => ({
      text,
      x: x / 2,
      y: y / 2,
      w: w / 2,
      h: h / 2,
    }));

    expect(decide(half, { x: 500, y: 150 }, 720)).toEqual(['Orb of Fusing', null]);
    // 230 px from the axis at 1440 lines are 115 at 720.
    expect(decide(half, { x: 720, y: 150 }, 720)).toBe('no-card');
  });
});

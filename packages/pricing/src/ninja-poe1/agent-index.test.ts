// @layer unit. The PoE1 agent index over a stored dense body: lines by block and name in document order, the spike guard
// over the prior bodies (`old: Stash/StashPricer.cs` NinjaPriceHistory: three priced points, strictly over 10x).
import { describe, expect, it } from 'vitest';
import { poe1NinjaIndexOf } from './agent-index.ts';

const body = (
  lines: readonly { name: string; variant?: string; chaos: number }[],
  type = 'UniqueAccessory',
) => JSON.stringify({ itemOverviews: [{ type, lines }] });

const MAGEBLOOD = { name: 'Mageblood', variant: '4 Flasks, Heavy Belt' } as const;

describe('poe1NinjaIndexOf', () => {
  it('reads the lines of a block and name in document order, the name compared case-insensitively', () => {
    const index = poe1NinjaIndexOf(
      body([
        { name: 'Mageblood', variant: '2 Flasks, Heavy Belt', chaos: 12698 },
        { name: 'Impresence', variant: 'Fire, Onyx Amulet', chaos: 8 },
        { ...MAGEBLOOD, chaos: 80904 },
      ]),
      [],
    );
    expect(index?.lines('UniqueAccessory', 'mageblood')).toEqual([
      { block: 'UniqueAccessory', variant: '2 Flasks, Heavy Belt', chaos: 12698, spiked: false },
      { block: 'UniqueAccessory', variant: '4 Flasks, Heavy Belt', chaos: 80904, spiked: false },
    ]);
    expect(index?.lines('UniqueWeapon', 'Mageblood')).toEqual([]);
  });

  it('answers null for a body that does not read as a dense overview', () => {
    expect([poe1NinjaIndexOf('not json', []), poe1NinjaIndexOf('{"lines":[]}', [])]).toEqual([
      null,
      null,
    ]);
  });

  const prior = (chaos: number) => body([{ ...MAGEBLOOD, chaos }]);
  it.each([
    {
      why: 'three priors, over 10x the dearest: the dearest prior, spiked',
      priors: [104, 96, 100],
      chaos: 80904,
      want: [104, true],
    },
    { why: 'exactly 10x is no spike', priors: [100, 96, 90], chaos: 1000, want: [1000, false] },
    {
      why: 'two priced points leave the guard disarmed',
      priors: [104, 96],
      chaos: 80904,
      want: [80904, false],
    },
    {
      why: 'a prior priced at 0 is no point',
      priors: [104, 96, 0],
      chaos: 80904,
      want: [80904, false],
    },
    {
      why: 'only the six newest priors count',
      priors: [0, 0, 0, 0, 0, 0, 100, 100, 100],
      chaos: 80904,
      want: [80904, false],
    },
  ])('spike guard: $why', ({ priors, chaos, want }) => {
    const index = poe1NinjaIndexOf(body([{ ...MAGEBLOOD, chaos }]), priors.map(prior));
    const [line] = index?.lines('UniqueAccessory', 'Mageblood') ?? [];
    expect([line?.chaos, line?.spiked]).toEqual(want);
  });

  it('spike guard: an unreadable prior is skipped, and a prior of another block or variant is no point', () => {
    const priors = [
      prior(104),
      'not json',
      prior(96),
      body([{ ...MAGEBLOOD, chaos: 1 }], 'UniqueArmour'),
      body([{ name: 'Mageblood', variant: '5 Flasks, Heavy Belt', chaos: 1 }]),
    ];
    const index = poe1NinjaIndexOf(body([{ ...MAGEBLOOD, chaos: 80904 }]), priors);
    expect(index?.lines('UniqueAccessory', 'Mageblood')[0]?.spiked).toBe(false);
  });
});

// @layer e2e. S6 R49, R50, AC52: the built PoE2 overlay, hidden on the fake daemon, draws the uniques an unidentified copy
// can be with their prices, and the line of a unique nobody lists, in the quick widget and in the price window at 1080p
// scaled 100, 150 and 225 %: each name and price whole, the buttons on further rows, nothing past the card.
// Only the real page shows a cut; the words and the order of the candidates: packages/price-panel/src/price-panel.test.ts.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { shootCards } from './card-shots.ts';
import { okResponse, overlayPerTest } from './scenario-support.ts';

const RING = ['Dream Fragments', 'Polcirkeln', 'Whisper of the Brotherhood'] as const;
const EIGHT = [
  ...RING,
  "Olroth's Resolve of the Unbroken Circle",
  'The Unidentified Relic of the Forgotten Vaal Architects',
  'Ventor',
  "Zerphi's Genesis",
  'Headhunter',
] as const;

const unlisted = (more: object): object => ({
  ...okResponse(),
  ...{ status: 'no-market', price: null, divine: null, basis: null, band: null, comparables: 0 },
  ...{ queryId: null, rung: null, spend: { searches: 0, fetches: 0 } },
  shown: { unit: 'exalted', price: null, band: null, info: null },
  ...more,
});
const candidates = (names: readonly string[], candidatePrices?: readonly object[]): object =>
  unlisted({
    uniqueCandidates: names,
    warnings: [
      `unidentified unique, not priced: several uniques roll on the base Sapphire Ring: ${names.join(', ')}`,
    ],
    ...(candidatePrices === undefined ? {} : { candidatePrices }),
  });

/** Each card and the text its last line of interest shows, which no other card has. */
const CARDS = [
  {
    name: 'eight',
    body: candidates(
      EIGHT,
      EIGHT.slice(0, 6).map((name, n) => ({
        ...{ name, amount: n < 4 ? 1234.5 - n : 87, unit: n < 4 ? 'divine' : 'exalted' },
        ...(n % 2 === 0 ? {} : { from: true }),
      })),
    ),
    buttons: 8,
    shows: 'from 1,233.5 divine',
  },
  {
    name: 'unlisted',
    body: unlisted({
      warnings: [
        'No market: nothing comparable is listed right now.',
        'poe.ninja prices it at 2.1 exalted for a copy of any roll, from 3815 listings',
      ],
    }),
    buttons: 0,
    shows: '3815 listings',
  },
] as const;

describe('prices of the uniques a copy can be, every window hidden', () => {
  const start = overlayPerTest();

  it(
    'eight candidates, two of them unpriced, and an unlisted unique stand whole in the quick widget and in the price window at each scale',
    async (test) => {
      const { shots, cut } = await shootCards(test, start, { prefix: 'candidates', cards: CARDS });

      expect(shots).toBe(5 * CARDS.length);
      expect(cut).toEqual([]);
    },
    loadScaledMs(240_000),
  );
});

// @layer unit. S21 R23, R34: every chip row of the one lookup with its exact text, title and tone, the age and source
// words, and an answer with none of the new members showing only S20's chips.
import { readFixture } from '@exile-workbench/config/testing';
import {
  parseJson,
  PriceAnswerSchema,
  type PriceAnswer,
  type PriceProgress,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { chipsOf, PARTIAL_TITLE, THIN_TITLE, TRASH_TITLE, UNID_TITLE } from './chips.ts';
import { ageText, sourceText } from './units.ts';

const PAGE = 'packages/contracts/fixtures/price/page-price-item-poe2.json';

const ringAnswer = (): PriceAnswer => {
  const read = parseJson(readFixture(PAGE), z.unknown(), 'page');
  const page: unknown = read.ok ? read.value : null;
  const response: unknown = Reflect.get(Object(Reflect.get(Object(page), 'cases')), 'ringExalted');
  const parsed = parseJson(
    JSON.stringify(Reflect.get(Object(response), 'response')),
    PriceAnswerSchema,
    'PriceAnswer',
  );
  if (!parsed.ok) {
    throw new Error('ringExalted is no PriceAnswer');
  }
  return parsed.value;
};

const FACTS = {
  droppedMods: ['+# to maximum Life', '#% increased Rarity'],
  loweredMins: true,
  soften: null,
  relaxedIdentity: ['corrupted'],
  medianAgeDays: 2.5,
  freshCount: 4,
  stale: true,
  priceFixing: true,
  populationSwap: { droppedText: 'Adds # to # Lightning Damage to Attacks', ratio: 3.2, total: 40 },
} as const;

const PROVISIONAL = {
  ask: '0123456789abcdef',
  phase: 'fetching',
  search: { n: 1, of: 5 },
  wait: null,
  provisional: { unit: 'exalted', price: 3, band: null, info: null },
} as const satisfies PriceProgress;

describe('chips', () => {
  it('an answer with every fact, cached and thin and unid shows the table rows in order with their exact text, title and tone', () => {
    const answer: PriceAnswer = {
      ...ringAnswer(),
      basis: 'band',
      comparables: 12,
      cached: true,
      ageMinutes: 150,
      cachedFrom: 'market-watch',
      thin: true,
      unidentified: true,
      facts: FACTS,
    };

    expect(chipsOf('ok', answer, null)).toEqual([
      { id: 'view', cls: 'ew-view', tone: 'pos', text: 'price', title: null },
      {
        id: 'cached',
        cls: 'ew-cached',
        tone: 'muted',
        text: 'checked 2 h ago',
        title: 'priced 2 h ago by background price watch; refresh to price it again',
      },
      {
        id: 'stale',
        cls: 'ew-fact ew-fact-stale',
        tone: 'warn',
        text: 'old listings',
        title: 'the newest similar listings are old, so the price may be out of date',
      },
      { id: 'thin', cls: 'ew-thin', tone: 'warn', text: 'rarely traded', title: THIN_TITLE },
      {
        id: 'unid',
        cls: 'ew-unid',
        tone: 'warn',
        text: 'price while unidentified',
        title: UNID_TITLE,
      },
      {
        id: 'ignored',
        cls: 'ew-fact ew-fact-ignored',
        tone: 'muted',
        text: 'ignored 2 mods',
        title: 'ignored: +# to maximum Life, #% increased Rarity',
      },
      {
        id: 'rolls',
        cls: 'ew-fact ew-fact-rolls',
        tone: 'muted',
        text: 'lower rolls included',
        title: 'items with lower rolls were compared too, because too few match yours',
      },
      {
        id: 'identity',
        cls: 'ew-fact ew-fact-identity',
        tone: 'muted',
        text: 'looser match',
        title: 'left out of the search, because too few items match yours: corrupted',
      },
      {
        id: 'held',
        cls: 'ew-fact ew-fact-held',
        tone: 'warn',
        text: 'priced with its rare modifier',
        title:
          'only items with "Adds # to # Lightning Damage to Attacks" were compared: without it there are 3.2 times as many for sale',
      },
      {
        id: 'refused',
        cls: 'ew-fact ew-fact-refused',
        tone: 'muted',
        text: '40 for sale without it',
        title:
          '40 similar items are for sale without "Adds # to # Lightning Damage to Attacks"; they were not compared',
      },
      {
        id: 'age',
        cls: 'ew-fact ew-fact-age',
        tone: 'muted',
        text: 'listed 3 days ago',
        title:
          'half of the compared items were listed 3 days ago or earlier; 4 of 12 in the last 2 days',
      },
      {
        id: 'fixing',
        cls: 'ew-fact ew-fact-fixing',
        tone: 'warn',
        text: 'asks far apart',
        title: 'sellers ask very different prices; this price is from the cheap end',
      },
    ]);
  });

  // The flag compares the commonest ask with the middle one (S4 R28); an anchor's price is the cheapest exact match,
  // at least twice the cheap end of the asks compared (S4 R31), and a thin anchor shows no price.
  it('asks far apart names the cheap end only when the price is the low end of the compared asks', () => {
    const titleOf = (basis: PriceAnswer['basis']) =>
      chipsOf('ok', { ...ringAnswer(), basis, facts: FACTS }, null).find((c) => c.id === 'fixing')
        ?.title;

    expect(titleOf('band')).toBe(
      'sellers ask very different prices; this price is from the cheap end',
    );
    expect(titleOf('anchor')).toBe('sellers ask very different prices');
    expect(titleOf(null)).toBe('sellers ask very different prices');
  });

  it('a running outcome with a provisional shows pricing and provisional, an answer with none of the new members only its view chip, and idle none', () => {
    const plain = ringAnswer();

    expect(chipsOf('running', null, PROVISIONAL).map((c) => [c.id, c.text, c.tone])).toEqual([
      ['view', 'pricing…', 'muted'],
      ['provisional', 'first guess', 'warn'],
    ]);
    expect(
      chipsOf('running', null, { ...PROVISIONAL, provisional: null }).map((c) => c.id),
    ).toEqual(['view']);
    expect(chipsOf('ok', plain, null).map((c) => c.id)).toEqual(['view']);
    expect(chipsOf('idle', null, null)).toEqual([]);
    // One ignored mod is singular; an empty list, no age without comparables.
    const one = { ...plain, comparables: 0, facts: { ...FACTS, droppedMods: ['x'], stale: false } };
    expect(chipsOf('ok', one, null).find((c) => c.id === 'ignored')?.text).toBe('ignored 1 mod');
    expect(chipsOf('ok', one, null).some((c) => c.id === 'age')).toBe(false);
  });

  it('the age reads minutes under an hour, whole hours up to 48 and days above, and the source maps every known origin and another check for the rest', () => {
    expect([0, 59, 60, 119, 120, 2880, 4320, 7300].map(ageText)).toEqual([
      '0 min',
      '59 min',
      '1 h',
      '1 h',
      '2 h',
      '48 h',
      '3 days',
      '5 days',
    ]);
    expect(
      ['panel', 'quick', 'overlay', 'market-watch', 'agent', undefined].map(sourceText),
    ).toEqual([
      'price window',
      'quick widget',
      'overlay',
      'background price watch',
      'another check',
      'another check',
    ]);
  });

  it('a trash answer shows a danger trash chip right after the view chip, an unmarked one none (S24 R29)', () => {
    expect(
      chipsOf('ok', { ...ringAnswer(), trash: true }, null)
        .slice(0, 2)
        .map((c) => [c.id, c.cls, c.text, c.tone, c.title]),
    ).toEqual([
      ['view', 'ew-view', 'price', 'pos', null],
      ['trash', 'ew-trash', 'not worth listing', 'danger', TRASH_TITLE],
    ]);
    expect(chipsOf('ok', ringAnswer(), null).map((c) => c.id)).not.toContain('trash');
  });

  // A partial price (modifier lines left out) and its frames (review W1).
  it('a partial price shows one amber chip in place of the view chip (S20 R21); a running frame marked partial shows it too, an unmarked one none', () => {
    const partial: PriceAnswer = { ...ringAnswer(), partial: true };

    expect(chipsOf('ok', partial, null).map((c) => [c.id, c.text, c.tone, c.title])).toEqual([
      ['partial', 'may be far too low', 'warn', PARTIAL_TITLE],
    ]);
    expect(chipsOf('ok', ringAnswer(), null).map((c) => c.id)).not.toContain('partial');
    expect(chipsOf('running', null, { ...PROVISIONAL, partial: true }).map((c) => c.id)).toContain(
      'partial',
    );
    expect(chipsOf('running', null, PROVISIONAL).map((c) => c.id)).not.toContain('partial');
  });
});

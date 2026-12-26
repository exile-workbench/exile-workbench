// @layer unit. PoE2 prices off the price check's table in request order, lines in
// divines with chaos and exalted at the pass's own rates; PoE1 prices in chaos off the stored pass's quote, divine at the
// pass's rate; the prose bound, the league, a missing pass and a missing module refuse.
import { describe, expect, it, vi } from 'vitest';
import {
  LeagueIdSchema,
  NinjaPriceTableSchema,
  type AgentNinjaItem,
  type Game,
  type LeagueId,
  type NinjaUniqueLine,
} from '@exile-workbench/contracts';
import { toAgentAnswer, type AgentAnswer, type AgentDoorOutcome } from '../refusal.ts';
import {
  readAgentNinja,
  type AgentNinjaDeps,
  type AgentPoe1Pass,
  type AgentPoe1Quote,
  type AgentUniqueQuote,
} from './index.ts';

const SIGNAL = new AbortController().signal;
const POE2 = LeagueIdSchema.parse('Forbidden Rites');
const leagueOf = (game: Game): LeagueId | null => (game === 'poe2' ? POE2 : null);

const DIVINE_CHAOS = 10.67;
const EXALTED_PER_DIVINE = 761.1;

const TABLE = NinjaPriceTableSchema.parse({
  v: 2,
  divineChaos: DIVINE_CHAOS,
  exaltedPerDivine: EXALTED_PER_DIVINE,
  exaltedChaos: DIVINE_CHAOS / EXALTED_PER_DIVINE,
  byTradeId: { chaos: 1, divine: DIVINE_CHAOS, exalted: DIVINE_CHAOS / EXALTED_PER_DIVINE },
  lines: {
    "Ahn's Citadel": { type: 'LineageSupportGems', divines: 0.06119, chaos: 0.65, thin: false },
    'Uncut Skill Gem (Level 20)': { type: 'UncutGems', divines: 7.97, chaos: 85, thin: true },
    'Uncut Skill Gem (Level 19)': {
      type: 'UncutGems',
      divines: 2,
      chaos: 21,
      thin: false,
      spike: { raw: 40, dearest: 2 },
    },
  },
  readTypes: ['Currency', 'UncutGems', 'LineageSupportGems', 'UniqueWeapons'],
  currencySha256: 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1',
  uniques: {},
});

const line = (variant: string, divines: number, listingCount: number): NinjaUniqueLine => ({
  type: 'UniqueWeapons',
  variant,
  divines,
  chaos: divines * DIVINE_CHAOS,
  listingCount,
  thin: listingCount < 10,
});

// A stub answering the quote for the one name it knows; the real quote's parity is the route module test's.
const quote: AgentUniqueQuote = (_table, query) =>
  query.name === 'Rampart Raptor'
    ? {
        match: 'name-only',
        line: { ...line('Tense Crossbow', 0.00424, 3295), corrupted: false },
        others: [line('Runemastered Tense Crossbow', 3, 4)],
      }
    : { match: 'none' };

const deps = (over: Partial<AgentNinjaDeps> = {}): AgentNinjaDeps => ({
  leagueOf,
  poe2: {
    pass: () => ({ ok: true, value: { table: TABLE, downloadedMs: 1786000000000 } }),
    uniqueQuote: quote,
  },
  ...over,
});

const ask = (items: AgentNinjaItem[], game?: Game) => ({
  items,
  purpose: 'price_build',
  ...(game === undefined ? {} : { game }),
});

const refusalOf = <A>(outcome: AgentDoorOutcome<A>): AgentAnswer | null =>
  outcome.ok ? null : toAgentAnswer(outcome.failure);

describe('agent ninja door, PoE2', () => {
  it('prices in request order: a unique with its candidates, a gem line, an uncut gem by level, none with a warning for another level', async () => {
    const outcome = await readAgentNinja(
      deps(),
      ask(
        [
          { key: 'weapon', kind: 'unique', name: 'Rampart Raptor', baseType: 'Siege Crossbow' },
          { key: 'support', kind: 'gem', name: "Ahn's Citadel", level: 1 },
          { key: 'uncut', kind: 'gem', name: 'Uncut Skill Gem', level: 20 },
          { key: 'guarded', kind: 'gem', name: 'Uncut Skill Gem', level: 19 },
          { key: 'unlisted', kind: 'gem', name: 'Uncut Skill Gem', level: 2 },
          { key: 'other', kind: 'gem', name: 'Uncut Skill Gem (Level 20)', level: 7 },
          { key: 'ring', kind: 'unique', name: 'No Such Ring', baseType: 'Gold Ring' },
        ],
        'poe2',
      ),
      SIGNAL,
    );
    const none = { divine: null, chaos: null, exalted: null, variant: null, listingCount: null };
    expect(outcome).toEqual({
      ok: true,
      answer: {
        ok: true,
        game: 'poe2',
        league: POE2,
        fetchedAt: '2026-08-06T07:06:40.000Z',
        unit: 'divine',
        perDivine: { chaos: 10.67, exalted: 761.1 },
        prices: [
          {
            key: 'weapon',
            divine: 0.00424,
            chaos: 0.00424 * 10.67,
            exalted: 0.00424 * 761.1,
            variant: 'Tense Crossbow',
            listingCount: 3295,
            match: 'name-only',
            corrupted: false,
            candidates: [
              {
                variant: 'Runemastered Tense Crossbow',
                divine: 3,
                chaos: 3 * 10.67,
                exalted: 3 * 761.1,
                listingCount: 4,
              },
            ],
          },
          {
            key: 'support',
            divine: 0.06119,
            chaos: 0.06119 * 10.67,
            exalted: 0.06119 * 761.1,
            variant: null,
            listingCount: null,
            match: 'exact',
            candidates: [],
          },
          {
            key: 'uncut',
            divine: 7.97,
            chaos: 7.97 * 10.67,
            exalted: 7.97 * 761.1,
            variant: null,
            listingCount: null,
            match: 'exact',
            candidates: [],
            thin: true,
          },
          {
            key: 'guarded',
            divine: 2,
            chaos: 2 * 10.67,
            exalted: 2 * 761.1,
            variant: null,
            listingCount: null,
            match: 'approx',
            candidates: [],
          },
          { key: 'unlisted', ...none, match: 'none', candidates: [] },
          {
            key: 'other',
            ...none,
            match: 'none',
            candidates: [],
            warning:
              "Uncut Skill Gem (Level 20) names level 20 but level 7 was asked: another level's line never answers",
          },
          { key: 'ring', ...none, match: 'none', candidates: [] },
        ],
      },
    });
  });

  it('a view with no servable pass answers 503 with its reason, no league its game text, no ninja module not served', async () => {
    const reason = 'no fresh poe2 rates (divine, exalted): no servable PoE2 overview of the league';
    const item: AgentNinjaItem = { key: 'k', kind: 'unique', name: 'x' };
    const missing = await readAgentNinja(
      deps({
        poe2: {
          pass: () => ({ ok: false, error: { reason: 'no-pass', text: reason } }),
          uniqueQuote: quote,
        },
      }),
      ask([item], 'poe2'),
      SIGNAL,
    );
    const noLeague = await readAgentNinja(
      deps({ leagueOf: () => null }),
      ask([item], 'poe2'),
      SIGNAL,
    );
    const off = await readAgentNinja({ leagueOf }, ask([item], 'poe2'), SIGNAL);
    expect([missing, noLeague, off].map((o) => refusalOf(o)?.body.error)).toEqual([
      reason,
      'no poe2 league configured',
      '/v1/agent/ninja/prices is not served: ninja is off',
    ]);
    expect(refusalOf(missing)?.status).toBe(503);
  });

  it('an item whose text and mutated lines pass 4000 characters together answers 400 naming it, before any read', async () => {
    const pass = vi.fn(() => ({ ok: false as const, error: { reason: 'no-league' as const } }));
    const outcome = await readAgentNinja(
      deps({ poe2: { pass, uniqueQuote: quote } }),
      ask(
        [
          { key: 'fits', kind: 'unique', name: 'a', text: 'x'.repeat(4000) },
          {
            key: 'Belt',
            kind: 'unique',
            name: 'b',
            text: 'x'.repeat(3990),
            mutated: ['y'.repeat(11)],
          },
        ],
        'poe2',
      ),
      SIGNAL,
    );
    expect(refusalOf(outcome)).toEqual({
      status: 400,
      headers: {},
      body: {
        ok: false,
        error: 'bad agent ninja prices: item Belt carries more than 4000 characters of mod text',
      },
    });
    expect(pass).not.toHaveBeenCalled();
  });
});

describe('agent ninja door, PoE1', () => {
  const POE1 = LeagueIdSchema.parse('Allflame');
  // A stub answering the PoE1 index's quote per key; the real rules' parity is the route module test's.
  const QUOTES: Readonly<Record<string, AgentPoe1Quote>> = {
    Belt: {
      match: 'variant-guessed',
      line: { variant: '4 Flasks, Heavy Belt', chaos: 80904 },
      candidates: [{ variant: '2 Flasks, Heavy Belt', chaos: 12698 }],
    },
    'gem 3': { match: 'nearest-lower', line: { variant: '20/20', chaos: 40 }, candidates: [] },
  };
  const NONE_QUOTE: AgentPoe1Quote = { match: 'none', line: null, candidates: [] };
  const poe1Pass = (divineChaos: number | null): AgentPoe1Pass => ({
    quote: (item) => QUOTES[item.key] ?? NONE_QUOTE,
    downloadedMs: 1789632000000,
    divineChaos,
  });
  const poe1Deps = (over: Partial<AgentNinjaDeps> = {}): AgentNinjaDeps => ({
    leagueOf: (game) => (game === 'poe1' ? POE1 : null),
    poe1: () => poe1Pass(200),
    ...over,
  });
  const items: AgentNinjaItem[] = [
    { key: 'Belt', kind: 'unique', name: 'Mageblood', baseType: 'Heavy Belt' },
    { key: 'Jewel 26725', kind: 'unique', name: 'The Red Dream' },
    { key: 'gem 3', kind: 'gem', name: 'Vaal Righteous Fire', level: 20, quality: 23 },
  ];

  it('prices in request order in chaos, divine divided by the pass rate, listingCount null, none for no line', async () => {
    const outcome = await readAgentNinja(poe1Deps(), ask(items), SIGNAL);
    expect(outcome).toEqual({
      ok: true,
      answer: {
        ok: true,
        league: POE1,
        fetchedAt: '2026-09-17T08:00:00.000Z',
        prices: [
          {
            key: 'Belt',
            chaos: 80904,
            divine: 404.52,
            variant: '4 Flasks, Heavy Belt',
            listingCount: null,
            match: 'variant-guessed',
            candidates: [{ variant: '2 Flasks, Heavy Belt', chaos: 12698, divine: 63.49 }],
          },
          {
            key: 'Jewel 26725',
            chaos: null,
            divine: null,
            variant: null,
            listingCount: null,
            match: 'none',
            candidates: [],
          },
          {
            key: 'gem 3',
            chaos: 40,
            divine: 0.2,
            variant: '20/20',
            listingCount: null,
            match: 'nearest-lower',
            candidates: [],
          },
        ],
      },
    });
  });

  it('a pass with no divine rate answers divine null beside the chaos, never a guessed rate', async () => {
    const outcome = await readAgentNinja(
      poe1Deps({ poe1: () => poe1Pass(null) }),
      ask([items[0] ?? { key: 'x', kind: 'gem' }]),
      SIGNAL,
    );
    const prices = outcome.ok && 'prices' in outcome.answer ? outcome.answer.prices : [];
    expect(prices.map((p) => [p.chaos, p.divine, p.candidates.map((c) => c.divine)])).toEqual([
      [80904, null, [null]],
    ]);
  });

  it('no readable pass answers 503 no rates archived, no league its text, no ninja-poe1 module not served', async () => {
    const item: AgentNinjaItem = { key: 'k', kind: 'unique', name: 'x' };
    const missing = await readAgentNinja(poe1Deps({ poe1: () => null }), ask([item]), SIGNAL);
    const noLeague = await readAgentNinja(poe1Deps({ leagueOf: () => null }), ask([item]), SIGNAL);
    const off = await readAgentNinja({ leagueOf }, ask([item], 'poe1'), SIGNAL);
    expect([missing, noLeague, off].map((o) => refusalOf(o))).toEqual([
      {
        status: 503,
        headers: {},
        body: { ok: false, error: 'no rates archived for the configured league' },
      },
      { status: 503, headers: {}, body: { ok: false, error: 'no league configured' } },
      {
        status: 503,
        headers: {},
        body: { ok: false, error: '/v1/agent/ninja/prices is not served: ninja-poe1 is off' },
      },
    ]);
  });
});

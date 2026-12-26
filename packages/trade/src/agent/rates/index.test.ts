// @layer unit. S34 R22, R4, AC22: the rates door reads the price check's own tables, PoE2 by S8's view, PoE1 by the stored pass.
import { describe, expect, it, vi } from 'vitest';
import {
  AgentRatesAnswerSchema,
  AgentRatesPoe1AnswerSchema,
  CurrencyIdSchema,
  LeagueIdSchema,
  RatesFromSchema,
  type AgentRatesAnswer,
  type CurrencyId,
  type Game,
  type LeagueId,
  type RatesFrom,
} from '@exile-workbench/contracts';
import { toAgentAnswer, type AgentAnswer, type AgentDoorOutcome } from '../refusal.ts';
import { readAgentRates, type AgentRatesDeps } from './index.ts';

const SIGNAL = new AbortController().signal;
const POE1 = LeagueIdSchema.parse('Allflame');
const POE2 = LeagueIdSchema.parse('Forbidden Rites');
const leagueOf = (game: Game): LeagueId => (game === 'poe1' ? POE1 : POE2);

// Every RatesFrom source: S37 widens the enum, and this map then stops compiling until the new values are listed.
const SOURCES = Object.values({
  archived: 'archived',
  'cx-digest': 'cx-digest',
  held: 'held',
  'trade-exchange': 'trade-exchange',
} as const satisfies { readonly [K in RatesFrom['source']]: K });

const from = (source: RatesFrom['source']): RatesFrom =>
  RatesFromSchema.parse({
    source,
    downloadedMs: 1786000000000,
    bodySha256: 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1',
    overviewId: 7,
  });

const poe2Answer = (ratesFrom: RatesFrom): AgentRatesAnswer =>
  AgentRatesAnswerSchema.parse({
    ok: true,
    game: 'poe2',
    league: POE2,
    fetchedAt: '2026-08-06T07:06:40.000Z',
    unit: 'chaos',
    perDivine: { chaos: 10.67, exalted: 761.1 },
    rates: { chaos: 1, divine: 10.67, exalted: 0.014019182761792143 },
    ratesFrom,
  });

// The PoE1 pass's table as poe1RatesOf builds it: chaos 1, divine off the pass, no exalted rate.
const poe1Table = (divine: number): ((id: CurrencyId) => number | null) => {
  const rates = new Map([
    [CurrencyIdSchema.parse('chaos'), 1],
    [CurrencyIdSchema.parse('divine'), divine],
  ]);
  return (id) => rates.get(id) ?? null;
};

const POE2_READ: NonNullable<AgentRatesDeps['poe2']> = () => ({
  ok: true,
  value: poe2Answer(from('archived')),
});
const POE1_READ: NonNullable<AgentRatesDeps['poe1']> = () => ({
  rates: { rateOf: poe1Table(200) },
  downloadedMs: 1789632000000,
});

const deps = (over: Partial<AgentRatesDeps> = {}): AgentRatesDeps => ({
  leagueOf,
  poe2: POE2_READ,
  poe1: POE1_READ,
  ...over,
});

const refusalOf = <A>(outcome: AgentDoorOutcome<A>): AgentAnswer | null =>
  outcome.ok ? null : toAgentAnswer(outcome.failure);
const answerOf = <A>(outcome: AgentDoorOutcome<A>): A | null =>
  outcome.ok ? outcome.answer : null;

describe('agent rates door', () => {
  it('game poe2 answers the price check view as AgentRatesAnswer, ratesFrom passed through for every source', async () => {
    for (const source of SOURCES) {
      const answer = poe2Answer(from(source));
      const poe2 = vi.fn(() => ({ ok: true as const, value: answer }));
      const poe1 = vi.fn(() => null);
      const outcome = await readAgentRates(deps({ poe2, poe1 }), { game: 'poe2' }, SIGNAL);
      expect(outcome).toEqual({ ok: true, answer });
      expect(poe2).toHaveBeenCalledWith(POE2);
      expect(poe1).not.toHaveBeenCalled();
      expect(AgentRatesAnswerSchema.safeParse(answerOf(outcome)).success).toBe(true);
      expect(RatesFromSchema.parse(answer.ratesFrom).source).toBe(source);
    }
  });

  it('a PoE2 view with no servable pass answers 503 with its reason by name, no league the PoE2 league text', async () => {
    const reason = 'no fresh poe2 rates (divine, exalted): no servable PoE2 overview of the league';
    const missing = await readAgentRates(
      deps({ poe2: () => ({ ok: false, error: { reason: 'too-old', text: reason } }) }),
      { game: 'poe2' },
      SIGNAL,
    );
    expect(refusalOf(missing)).toEqual({
      status: 503,
      headers: {},
      body: { ok: false, error: reason },
    });
    const viewNoLeague = await readAgentRates(
      deps({ poe2: () => ({ ok: false, error: { reason: 'no-league' } }) }),
      { game: 'poe2' },
      SIGNAL,
    );
    const noLeague = await readAgentRates(deps({ leagueOf: () => null }), { game: 'poe2' }, SIGNAL);
    expect([refusalOf(viewNoLeague)?.body.error, refusalOf(noLeague)?.body.error]).toEqual([
      'no poe2 league configured',
      'no poe2 league configured',
    ]);
  });

  it("a PoE1 pass answers ratesResponse's shape with the pass's numbers and no game", async () => {
    const poe2 = vi.fn(() => ({ ok: false as const, error: { reason: 'no-league' as const } }));
    const outcome = await readAgentRates(deps({ poe2 }), {}, SIGNAL);
    expect(outcome).toEqual({
      ok: true,
      answer: {
        ok: true,
        league: POE1,
        fetchedAt: '2026-09-17T08:00:00.000Z',
        rates: { chaos: 1, divine: 200 },
      },
    });
    expect(poe2).not.toHaveBeenCalled();
    expect(AgentRatesPoe1AnswerSchema.safeParse(answerOf(outcome)).success).toBe(true);
    expect(await readAgentRates(deps(), { game: 'poe1' }, SIGNAL)).toEqual(outcome);
  });

  it('no servable PoE1 pass, or one with no divine rate, answers 503 no rates archived for the configured league', async () => {
    const answers = await Promise.all(
      [
        () => null,
        () => ({ rates: null, downloadedMs: 1 }),
        () => ({ rates: { rateOf: () => null }, downloadedMs: 1 }),
      ].map(async (poe1) => refusalOf(await readAgentRates(deps({ poe1 }), {}, SIGNAL))),
    );
    const expected = {
      status: 503,
      headers: {},
      body: { ok: false, error: 'no rates archived for the configured league' },
    };
    expect(answers).toEqual([expected, expected, expected]);
    const noLeague = await readAgentRates(deps({ leagueOf: () => null }), {}, SIGNAL);
    expect(refusalOf(noLeague)?.body.error).toBe('no league configured');
  });

  it('a missing peer module is not served, per game', async () => {
    const off1 = await readAgentRates({ leagueOf, poe2: POE2_READ }, {}, SIGNAL);
    const off2 = await readAgentRates({ leagueOf, poe1: POE1_READ }, { game: 'poe2' }, SIGNAL);
    expect([refusalOf(off1)?.body.error, refusalOf(off2)?.body.error]).toEqual([
      '/v1/agent/rates is not served: ninja-poe1 is off',
      '/v1/agent/rates is not served: ninja is off',
    ]);
  });
});

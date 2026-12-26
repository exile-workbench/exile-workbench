// @layer unit. S6 R30, AC29: every answer and refusal of S1's page-price-item-poe2.json maps to the view R30 names,
// and no view depends on the words of `error`.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { reduceAnswer, type PanelView, type PriceReply } from './panel-state.ts';

const PAGE = 'packages/contracts/fixtures/price/page-price-item-poe2.json';

type Entry = { readonly status: number; readonly response: Readonly<Record<string, unknown>> };

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const entriesOf = (value: unknown, name: string): Readonly<Record<string, Entry>> => {
  if (!isRecord(value)) {
    throw new Error(`page-price-item-poe2.json: ${name} is not an object`);
  }
  const out: Record<string, Entry> = {};
  for (const [label, entry] of Object.entries(value)) {
    if (!isRecord(entry) || typeof entry['status'] !== 'number' || !isRecord(entry['response'])) {
      throw new Error(`page-price-item-poe2.json: ${name}.${label} has no status and response`);
    }
    out[label] = { status: entry['status'], response: entry['response'] };
  }
  return out;
};

const readPage = async (): Promise<{
  cases: Readonly<Record<string, Entry>>;
  errors: Readonly<Record<string, Entry>>;
}> => {
  const page: unknown = await new Response(readFixture(PAGE)).json();
  if (!isRecord(page)) {
    throw new Error('page-price-item-poe2.json is not an object');
  }
  return { cases: entriesOf(page['cases'], 'cases'), errors: entriesOf(page['errors'], 'errors') };
};

const replyOf = (httpStatus: number, body: unknown): PriceReply => ({
  kind: 'answer',
  httpStatus,
  text: JSON.stringify(body),
});

const CASE_VIEWS: Readonly<Record<string, PanelView>> = {
  ringExalted: 'ok',
  ringHeldRates: 'ok',
  ringChaos: 'ok',
  ringDivine: 'ok',
  ringTenthChaos: 'ok',
  ringSubStepChaos: 'ok',
  staleBand: 'insufficient',
  thinAnchor: 'insufficient',
  noMarket: 'no-market',
  uncutGemExchange: 'ok',
  thinExchange: 'ok',
  currencyStack: 'ok',
  replayed: 'ok',
} as const;

const ERROR_WORDS = ['budget', 'paused', 'one-sender', ''] as const;

describe('panel state', () => {
  it('every case of page-price-item-poe2.json maps to the view R30 names, a budget refusal is refused, and no branch reads error words', async () => {
    const { cases, errors } = await readPage();
    expect(Object.keys(cases)).toEqual(Object.keys(CASE_VIEWS));
    for (const [label, entry] of Object.entries(cases)) {
      expect(reduceAnswer(replyOf(entry.status, entry.response)), label).toBe(CASE_VIEWS[label]);
    }

    // A no-market answer naming the uniques of a shared base is the candidates view.
    const noMarket = cases['noMarket'];
    expect(noMarket).toBeDefined();
    const candidates = { ...noMarket?.response, uniqueCandidates: ['Headhunter', 'Waistgate'] };
    expect(reduceAnswer(replyOf(200, candidates))).toBe('candidates');

    // The old door's refusals (no reason): refused.
    expect(Object.keys(errors)).toHaveLength(9);
    for (const [label, entry] of Object.entries(errors)) {
      expect(reduceAnswer(replyOf(entry.status, entry.response)), label).toBe('refused');
    }

    const budget = { ok: false, error: 'budget', reason: 'budget', retryAfterSec: 3 };
    expect(reduceAnswer(replyOf(429, budget))).toBe('refused');
    const oneSender = { ok: false, error: 'not ready', reason: 'one-sender' };
    expect(reduceAnswer(replyOf(503, oneSender))).toBe('refused');
    const rateLimited = {
      ok: false,
      error: 'rate limited',
      reason: 'rate-limited',
      retryAfterSec: 4,
    };
    expect(reduceAnswer(replyOf(429, rateLimited))).toBe('refused');

    // No branch reads error's words: any text in `error` leaves every view as it was.
    const refusals: readonly Entry[] = [
      ...Object.values(errors),
      { status: 429, response: budget },
      { status: 503, response: oneSender },
    ];
    for (const entry of refusals) {
      const view = reduceAnswer(replyOf(entry.status, entry.response));
      for (const words of ERROR_WORDS) {
        const reworded = { ...entry.response, error: words };
        expect(reduceAnswer(replyOf(entry.status, reworded)), words).toBe(view);
      }
    }
  });

  it('no answer from main, a non-JSON answer and a body that is neither an answer nor a refusal are fault', () => {
    expect(reduceAnswer({ kind: 'no-answer', cause: 'connection refused' })).toBe('fault');
    expect(reduceAnswer({ kind: 'answer', httpStatus: 200, text: 'not json' })).toBe('fault');
    expect(reduceAnswer({ kind: 'answer', httpStatus: 403, text: 'Forbidden' })).toBe('fault');
    expect(reduceAnswer(replyOf(200, { ok: false, error: 'x' }))).toBe('fault');
    expect(reduceAnswer(replyOf(502, { ok: true }))).toBe('fault');
  });

  it("main's 502 daemon unavailable is fault, never a legacy refusal, while another legacy refusal stays refused", () => {
    const down = { ok: false, error: 'daemon unavailable: connect ECONNREFUSED' };
    expect(reduceAnswer(replyOf(502, down))).toBe('fault');
    expect(reduceAnswer(replyOf(400, { ok: false, error: 'bad item' }))).toBe('refused');
  });
});

// @layer unit. Answer classification over the recorded and synthetic tapes: AC10 the order, AC11 the TradeError, AC12 the search answer.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { TransportResponse } from '../bank/types.ts';
import { classify } from './classify.ts';
import { tapeToResponse } from './fixtures/tape.ts';

const RECORDED = 'packages/contracts/fixtures/trade2/';
const SYNTHETIC = 'packages/trade/src/client/fixtures/synthetic/';

const tape = (path: string): TransportResponse => {
  const raw = parseJson(readFixture(path), z.unknown(), path);
  if (!raw.ok) {
    throw new Error(`${path} does not parse`);
  }
  return tapeToResponse(raw.value);
};

const answer = (
  status: number,
  body: string,
  headers: Readonly<Record<string, string>> = { 'content-type': 'application/json' },
): TransportResponse => ({ status, headers, body: new TextEncoder().encode(body) });

// The recorded r3 search answer as an object, to vary one member per case.
const r3Body = (): Record<string, unknown> => {
  const text = new TextDecoder().decode(tape(`${RECORDED}r3.json`).body);
  const parsed = parseJson(text, z.record(z.string(), z.unknown()), 'r3 body');
  if (!parsed.ok) {
    throw new Error('r3 body does not parse');
  }
  return parsed.value;
};

const searchWith = (
  change: (body: Record<string, unknown>) => Record<string, unknown>,
): TransportResponse => answer(200, JSON.stringify(change(r3Body())));

const without = (body: Record<string, unknown>, key: string): Record<string, unknown> =>
  Object.fromEntries(Object.entries(body).filter(([k]) => k !== key));

const labelOf = (classified: ReturnType<typeof classify>): string => {
  const { result } = classified;
  if (result.ok) {
    return 'ok';
  }
  return result.error.kind === 'transport' ? result.error.cause : 'TradeError';
};

const tradeErrorOf = (
  classified: ReturnType<typeof classify>,
): { status: number; code: number | null; message: string; class: string } => {
  if (classified.result.ok || classified.result.error.kind !== 'trade-error') {
    throw new Error(`expected a TradeError, got ${labelOf(classified)}`);
  }
  expect(classified.outcome).toBe('trade-error');
  const { status, code, message } = classified.result.error;
  return { status, code, message, class: classified.result.error.class };
};

describe('classify', () => {
  it('a cf-mitigated 403, an HTML 403, a 200 error body, r6.json, search-bogus34f.json, an empty 502 and a 200 with result x are challenge, challenge, TradeError, TradeError, TradeError, http, shape', () => {
    const errorAt200 = classify(
      'search',
      answer(200, '{"error":{"code":2,"message":"Invalid query"}}'),
    );
    const r6 = classify('fetch', tape(`${RECORDED}r6.json`));
    const bogus = classify('search', tape(`${RECORDED}f/search-bogus34f.json`));
    const empty502 = classify('fetch', tape(`${SYNTHETIC}synthetic-empty-502.json`));
    const cases = [
      classify('search', tape(`${SYNTHETIC}synthetic-cf-mitigated-403.json`)),
      classify('search', tape(`${SYNTHETIC}synthetic-html-403.json`)),
      errorAt200,
      r6,
      bogus,
      empty502,
      classify('search', tape(`${SYNTHETIC}synthetic-result-x.json`)),
    ];

    expect(cases.map(labelOf)).toEqual([
      'challenge',
      'challenge',
      'TradeError',
      'TradeError',
      'TradeError',
      'http',
      'shape',
    ]);
    expect(cases.map((c) => c.outcome)).toEqual([
      'challenge',
      'challenge',
      'trade-error',
      'trade-error',
      'trade-error',
      'http',
      'shape',
    ]);
    expect(tradeErrorOf(errorAt200)).toEqual({
      status: 200,
      code: 2,
      message: 'Invalid query',
      class: 'query',
    });
    expect(tradeErrorOf(r6)).toEqual({
      status: 400,
      code: 2,
      message: 'Invalid query',
      class: 'query',
    });
    expect(tradeErrorOf(bogus)).toEqual({
      status: 400,
      code: 2,
      message: 'Unknown status type',
      class: 'query',
    });
    expect(empty502.result).toEqual({
      ok: false,
      error: {
        kind: 'transport',
        cause: 'http',
        status: 502,
        detail: 'HTTP 502',
        retryAfterMs: null,
      },
    });
    // A JSON 403 is a session refusal, an HTML one never is.
    expect(tradeErrorOf(classify('search', answer(403, '{"error":{"code":8}}'))).class).toBe(
      'session',
    );
  });

  it('a 429 with code 3 and Retry-After 60 is a rate-limited TradeError, an error without a string message keeps its raw text, error null or a string parses as a normal answer, a bare 429 is code null, a 401 code 8 is session', () => {
    const limited = tape(`${SYNTHETIC}synthetic-429.json`);
    expect(limited.headers['retry-after']).toBe('60');
    expect(tradeErrorOf(classify('fetch', limited))).toEqual({
      status: 429,
      code: 3,
      message: 'Rate limit exceeded',
      class: 'rate-limited',
    });
    // code 3 at a 400 is rate-limited too.
    expect(tradeErrorOf(classify('search', answer(400, '{"error":{"code":3}}'))).class).toBe(
      'rate-limited',
    );

    expect(
      tradeErrorOf(classify('search', answer(400, '{"error":{"code":"7","message":5}}'))),
    ).toEqual({ status: 400, code: null, message: '{"code":"7","message":5}', class: 'other' });

    for (const error of ['null', '"x"']) {
      const parsed = classify('search', answer(200, `{"error":${error},"result":[],"total":0}`));
      expect(parsed.outcome).toBe('ok');
      expect(parsed.result.ok && parsed.result.value.total).toBe(0);
    }

    expect(tradeErrorOf(classify('search', answer(429, '', {})))).toEqual({
      status: 429,
      code: null,
      message: '',
      class: 'rate-limited',
    });
    const html = `<html>${'x'.repeat(300)}</html>`;
    expect(
      tradeErrorOf(classify('search', answer(429, html, { 'content-type': 'text/html' }))),
    ).toEqual({ status: 429, code: null, message: html.slice(0, 200), class: 'rate-limited' });

    expect(tradeErrorOf(classify('search', tape(`${SYNTHETIC}synthetic-401.json`)))).toEqual({
      status: 401,
      code: 8,
      message: 'Unauthorized',
      class: 'session',
    });
  });

  it('r3.json keeps its id, 100 ids and total 10000, an absent or null total is null, a string total, a missing id and 101 ids are shape', () => {
    const recorded = r3Body();
    const parsed = classify('search', tape(`${RECORDED}r3.json`));
    if (!parsed.result.ok) {
      throw new Error('r3.json does not classify as an answer');
    }
    expect(parsed.outcome).toBe('ok');
    expect(parsed.result.value.id).toBe(recorded['id']);
    expect(parsed.result.value.result).toEqual(recorded['result']);
    expect(parsed.result.value.result).toHaveLength(100);
    expect(parsed.result.value.total).toBe(10000);

    const totalOf = (response: TransportResponse): unknown => {
      const r = classify('search', response).result;
      return r.ok ? r.value.total : 'failed';
    };
    expect(totalOf(searchWith((b) => without(b, 'total')))).toBeNull();
    expect(totalOf(searchWith((b) => ({ ...b, total: null })))).toBeNull();

    const ids = parsed.result.value.result;
    const shapes = [
      searchWith((b) => ({ ...b, total: '10' })),
      searchWith((b) => without(b, 'id')),
      searchWith((b) => ({ ...b, result: [...ids, 'a'.repeat(64)] })),
    ].map((response) => classify('search', response));
    expect(shapes.map(labelOf)).toEqual(['shape', 'shape', 'shape']);
    expect(shapes.map((s) => s.outcome)).toEqual(['shape', 'shape', 'shape']);
  });

  it('an HTML login page on 200 is a shape failure whose detail names the content type', () => {
    const login = classify(
      'search',
      answer(200, '<html>login</html>', { 'content-type': 'text/html; charset=utf-8' }),
    );
    expect(login.outcome).toBe('shape');
    const detail =
      !login.result.ok && login.result.error.kind === 'transport' ? login.result.error.detail : '';
    expect(detail.startsWith('content-type text/html; charset=utf-8')).toBe(true);
  });
});

describe('classify account page (S16 R24)', () => {
  it('a 200 HTML page passes through as text, a 302 is http 302, an HTML 403 a challenge', () => {
    const html = { 'content-type': 'text/html; charset=utf-8' } as const;
    const page = classify(
      'account',
      answer(200, '<a href="/account/view-profile/Exile-1234">', html),
    );
    expect(page).toEqual({
      result: { ok: true, value: '<a href="/account/view-profile/Exile-1234">' },
      outcome: 'ok',
    });
    const moved = classify('account', answer(302, '', { location: '/login' }));
    expect(moved.outcome).toBe('http');
    expect(
      !moved.result.ok && moved.result.error.kind === 'transport' && moved.result.error.status,
    ).toBe(302);
    expect(classify('account', answer(403, '<html>', html)).outcome).toBe('challenge');
  });
});

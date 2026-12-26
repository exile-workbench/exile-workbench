// @layer unit. The bank route logic (R21): priority words, body checks, the 413 mapping and the observe and grant answers.
import { describe, expect, it } from 'vitest';
import {
  grantAnswer,
  bodyTooLarge,
  observeAnswer,
  parseGrantBody,
  parseObserveBody,
  parsePriority,
} from './route-logic.ts';

describe('bank route logic', () => {
  it('reads click, interactive and background in any case, absent as click, and refuses anything else', () => {
    expect(parsePriority(undefined)).toBe('click');
    expect(parsePriority('Click')).toBe('click');
    expect(parsePriority('INTERACTIVE')).toBe('click');
    expect(parsePriority('Background')).toBe('background');
    expect(parsePriority('Agent2')).toBeNull();
    expect(parsePriority('agent')).toBeNull();
    expect(parsePriority(null)).toBeNull();
    expect(parsePriority(3)).toBeNull();
  });

  it('refuses an unknown family, headers that are not an object and an unknown priority with the S1 words', () => {
    expect(parseObserveBody({ family: 'nope', headers: {} })).toEqual({
      ok: false,
      error: { ok: false, error: 'unknown family' },
    });
    expect(parseObserveBody(null)).toEqual({
      ok: false,
      error: { ok: false, error: 'unknown family' },
    });
    expect(parseObserveBody({ family: 'search', headers: null })).toEqual({
      ok: false,
      error: { ok: false, error: 'headers must be an object' },
    });
    expect(parseGrantBody({ family: 'search', priority: 'Agent2' })).toEqual({
      ok: false,
      error: { ok: false, error: 'unknown priority' },
    });
  });

  it('fills the contract defaults: origin empty, headers empty, priority click, and an absent status is null (R20), not 0', () => {
    expect(parseObserveBody({ family: 'fetch' })).toEqual({
      ok: true,
      value: { family: 'fetch', origin: '', status: null, headers: {} },
    });
    expect(parseObserveBody({ family: 'fetch', status: 429 })).toEqual({
      ok: true,
      value: { family: 'fetch', origin: '', status: 429, headers: {} },
    });
    expect(parseGrantBody({ family: 'fetch', origin: 'tab' })).toEqual({
      ok: true,
      value: { family: 'fetch', origin: 'tab', priority: 'click' },
    });
  });

  it('answers a grant with no waitMs, a refusal with its wait and a stop with 0', () => {
    expect(grantAnswer({ kind: 'granted' })).toStrictEqual({ granted: true });
    expect(
      grantAnswer({ kind: 'refused', reason: 'background-wait', retryAfterMs: 5500 }),
    ).toStrictEqual({ granted: false, waitMs: 5500 });
    expect(grantAnswer({ kind: 'stopped' })).toStrictEqual({ granted: false, waitMs: 0 });
    expect(observeAnswer({ observed: true, burned: 2 })).toStrictEqual({
      ok: true,
      observed: true,
      burned: 2,
    });
  });

  it('maps Fastify body-too-large to the S1 refusal body too large and nothing else', () => {
    expect(bodyTooLarge({ code: 'FST_ERR_CTP_BODY_TOO_LARGE', message: 'too big' })).toEqual({
      ok: false,
      error: 'body too large',
    });
    expect(bodyTooLarge({ code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE', message: 'x' })).toBeNull();
    expect(bodyTooLarge(new Error('x'))).toBeNull();
  });
});

// @layer unit. S6 R24: the rate header tap keeps GGG's last rate headers per family for EE2.
import { describe, expect, it } from 'vitest';
import { createRateHeaderTap } from './rate-headers.ts';

const fetchHeaders = (used: number): Record<string, string> => ({
  'Content-Type': 'application/json',
  'Set-Cookie': 'POESESSID=x',
  'X-Rate-Limit-Rules': 'Account',
  'X-Rate-Limit-Account': '6:4:10',
  'X-Rate-Limit-Account-State': `${String(used)}:4:0`,
});

describe('rate header tap', () => {
  it('keeps the last own rate headers per family, lower-cased, nothing else; an answer without rules or an outside spend keeps the last', () => {
    const tap = createRateHeaderTap();
    expect(tap.headersOf('fetch')).toEqual({});
    tap.observe({
      identity: 'own',
      family: 'fetch',
      spender: 'own',
      origin: 'test',
      priority: 'click',
      status: 200,
      headers: fetchHeaders(1),
    });
    tap.observe({
      identity: 'own',
      family: 'fetch',
      spender: 'own',
      origin: 'test',
      priority: 'click',
      status: 200,
      headers: fetchHeaders(2),
    });
    tap.observe({
      identity: 'own',
      family: 'fetch',
      spender: 'own',
      origin: 'test',
      priority: 'click',
      status: 502,
      headers: {},
    });
    tap.observe({
      identity: 'own',
      family: 'fetch',
      spender: 'outside',
      status: 200,
      headers: fetchHeaders(4),
    });
    expect(tap.headersOf('fetch')).toEqual({
      'x-rate-limit-rules': 'Account',
      'x-rate-limit-account': '6:4:10',
      'x-rate-limit-account-state': '2:4:0',
    });
    expect(tap.headersOf('search')).toEqual({});
  });
});

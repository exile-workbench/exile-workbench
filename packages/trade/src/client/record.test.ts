// @layer unit. The archive record builder (R19, R20): exact text, header allow-list, base64, too-large, no secrets.
import { LeagueIdSchema, QueryIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { buildRecord, type RecordAnswer, type RecordInput } from './record.ts';

const SESSION = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SEARCH_BODY =
  '{ "query": {"status":{"option":"securable"}, "name":"\\u00e9"},\n"sort":{"price":"asc"} }';
const ANSWER_TEXT = '{"id":"Ab12Cd","result":["ff00"],"total":1}';

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

const input = (answer: RecordAnswer, outcome: RecordInput['outcome']): RecordInput => {
  // A field beyond the declared three, as a careless caller could pass: the record must not carry it.
  const sentHeaders = {
    accept: 'application/json',
    'user-agent': 'ExileWorkbench/0.0.0 (contact: user@example.com)',
    'content-type': 'application/json',
    cookie: `POESESSID=${SESSION}`,
  };
  return {
    id: 'rec-1',
    ts: 1_700_000_000_000,
    durationMs: 123,
    kind: 'search',
    identity: 'own-1',
    priority: 'click',
    origin: 'test',
    league: LeagueIdSchema.parse('Forbidden Rites'),
    queryId: QueryIdSchema.parse('Ab12Cd'),
    parentId: null,
    chunk: null,
    request: {
      method: 'POST',
      path: '/api/trade2/search/poe2/Forbidden%20Rites',
      body: SEARCH_BODY,
    },
    requestHeaders: sentHeaders,
    answer,
    outcome,
  };
};

const RESPONSE_HEADERS = {
  'Content-Type': 'application/json',
  Date: 'Tue, 27 Oct 2026 19:00:00 GMT',
  'Retry-After': '60',
  'CF-Mitigated': 'challenge',
  'X-Rate-Limit-Policy': 'trade-search-request-limit',
  'X-Rate-Limit-Rules': 'Account',
  'x-rate-limit-account': '5:10:60',
  'x-rate-limit-account-state': '1:10:0',
  'Set-Cookie': `POESESSID=${SESSION}; path=/`,
  cookie: `POESESSID=${SESSION}`,
  server: 'cloudflare',
  'x-powered-by': 'x',
} as const;

describe('record', () => {
  it('a record holds the exact request and response text, only allow-listed lower-cased response headers, base64 for non-UTF-8 bytes, null bodies with the bytes read on too-large, and no cookie, set-cookie or session value', () => {
    const okBytes = encode(`\uFEFF${ANSWER_TEXT}`);
    const ok = buildRecord(
      input({ read: 'body', status: 200, headers: RESPONSE_HEADERS, body: okBytes }, 'ok'),
    );
    expect(ok).toEqual({
      v: 1,
      id: 'rec-1',
      ts: 1_700_000_000_000,
      durationMs: 123,
      game: 'poe2',
      kind: 'search',
      identity: 'own-1',
      priority: 'click',
      origin: 'test',
      league: 'Forbidden Rites',
      queryId: 'Ab12Cd',
      parentId: null,
      chunk: null,
      method: 'POST',
      url: '/api/trade2/search/poe2/Forbidden%20Rites',
      requestHeaders: {
        accept: 'application/json',
        'user-agent': 'ExileWorkbench/0.0.0 (contact: user@example.com)',
        'content-type': 'application/json',
      },
      requestBody: SEARCH_BODY,
      status: 200,
      responseHeaders: {
        'content-type': 'application/json',
        date: 'Tue, 27 Oct 2026 19:00:00 GMT',
        'retry-after': '60',
        'cf-mitigated': 'challenge',
        'x-rate-limit-policy': 'trade-search-request-limit',
        'x-rate-limit-rules': 'Account',
        'x-rate-limit-account': '5:10:60',
        'x-rate-limit-account-state': '1:10:0',
      },
      body: `\uFEFF${ANSWER_TEXT}`,
      bodyBase64: null,
      bodyBytes: okBytes.byteLength,
      outcome: 'ok',
    });

    const invalid = Uint8Array.from([0x7b, 0xff, 0xfe, 0x22, 0xc3]);
    const raw = buildRecord(
      input({ read: 'body', status: 200, headers: {}, body: invalid }, 'shape'),
    );
    expect(raw.body).toBeNull();
    expect(raw.bodyBase64).toBe(Buffer.from(invalid).toString('base64'));
    expect(Buffer.from(raw.bodyBase64 ?? '', 'base64')).toEqual(Buffer.from(invalid));
    expect(raw.bodyBytes).toBe(5);

    const tooLarge = buildRecord(
      input(
        { read: 'none', status: 200, headers: RESPONSE_HEADERS, bytesRead: 33_554_433 },
        'too-large',
      ),
    );
    expect(tooLarge).toMatchObject({
      status: 200,
      body: null,
      bodyBase64: null,
      bodyBytes: 33_554_433,
      outcome: 'too-large',
    });
    expect(tooLarge.responseHeaders['content-type']).toBe('application/json');

    const noAnswer = buildRecord(
      input({ read: 'none', status: null, headers: {}, bytesRead: 0 }, 'timeout'),
    );
    expect(noAnswer).toMatchObject({ status: null, responseHeaders: {}, body: null, bodyBytes: 0 });

    for (const record of [ok, raw, tooLarge, noAnswer]) {
      const text = JSON.stringify(record).toLowerCase();
      expect(text).not.toContain(SESSION);
      expect(text).not.toContain('cookie');
      expect(text).not.toContain('poesessid');
    }
  });

  it('a GET keeps a null request body, no content-type, and a chunk of its own', () => {
    const record = buildRecord({
      ...input({ read: 'body', status: 200, headers: {}, body: new Uint8Array() }, 'ok'),
      kind: 'fetch',
      chunk: { index: 1, of: 3 },
      parentId: 'rec-0',
      request: { method: 'GET', path: '/api/trade2/fetch/ff00?query=Ab12Cd', body: null },
      requestHeaders: { accept: 'application/json', 'user-agent': 'ExileWorkbench/0.0.0' },
    });
    expect(record.requestHeaders).toEqual({
      accept: 'application/json',
      'user-agent': 'ExileWorkbench/0.0.0',
    });
    expect(record).toMatchObject({
      method: 'GET',
      requestBody: null,
      chunk: { index: 1, of: 3 },
      parentId: 'rec-0',
      body: '',
      bodyBytes: 0,
    });
  });
});

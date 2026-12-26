// @layer unit. The client's status snapshot (R25, AC25) through `createTrade2Client`: counts from real calls, no I/O.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createFakeClock } from '../testing/fake-clock.ts';
import type { TransportResponse } from '../bank/types.ts';
import { createTrade2Client } from './create.ts';
import { tapeToResponse } from './fixtures/tape.ts';
import { createFakeBank, createFakeTransport, fakeSession } from './testing.ts';
import type { CallInput } from './types.ts';

const RECORDED = 'packages/contracts/fixtures/trade2/';
const SYNTHETIC = 'packages/trade/src/client/fixtures/synthetic/';
const LEAGUE = 'Forbidden Rites';

const TapeSchema = z.looseObject({ path: z.string(), requestBody: z.unknown().optional() });
const ExchangeBodySchema = z.looseObject({
  query: z.looseObject({ status: z.looseObject({ option: z.string() }) }),
});

type Tape = {
  readonly path: string;
  readonly requestBody: unknown;
  readonly response: TransportResponse;
};

const rawOf = (file: string): unknown => {
  const raw = parseJson(readFixture(file), z.unknown(), file);
  if (!raw.ok) {
    throw new Error(`fixture ${file} is not JSON`);
  }
  return raw.value;
};

const responseOf = (file: string): TransportResponse => tapeToResponse(rawOf(file));

const tape = (file: string): Tape => {
  const raw = { value: rawOf(file) };
  const parsed = TapeSchema.parse(raw.value);
  return {
    path: parsed.path,
    requestBody: parsed.requestBody,
    response: tapeToResponse(raw.value),
  };
};

const call = (): CallInput => ({
  priority: 'click',
  origin: 'test',
  signal: new AbortController().signal,
});

const securable = (requestBody: unknown): string => {
  const body = ExchangeBodySchema.parse(requestBody);
  return JSON.stringify({ ...body, query: { ...body.query, status: { option: 'securable' } } });
};

describe('client status', () => {
  it('status answers with throwing archive and transport fakes after a search, a 3-chunk fetch and an exchange, counts each kind and outcome, and reads session unknown, refused after a 401, ok after a later 200', async () => {
    const search = tape(`${RECORDED}r3.json`);
    const fetched = tape(`${RECORDED}r5.json`);
    const exchange = tape(`${RECORDED}r9-E2.json`);
    const unauthorized = responseOf(`${SYNTHETIC}synthetic-401.json`);
    const broken = { now: false, nextSearch: search.response };
    const transport = createFakeTransport(async (req) => {
      if (broken.now) {
        throw new Error('status() must not send');
      }
      const routes: readonly [string, TransportResponse][] = [
        ['/api/trade2/search/', broken.nextSearch],
        ['/api/trade2/fetch/', fetched.response],
        ['/api/trade2/exchange/', exchange.response],
      ];
      const route = routes.find(([prefix]) => req.path.startsWith(prefix));
      if (route === undefined) {
        throw new Error(`no tape for ${req.path}`);
      }
      return Promise.resolve({ ok: true, value: route[1] });
    });
    let records = 0;
    const clock = createFakeClock({ wallMs: 1_792_000_000_000 });
    const bank = createFakeBank();
    const client = createTrade2Client({
      acquire: bank.acquire,
      observe: bank.observe,
      transport,
      session: fakeSession('abc123def456'),
      appendRecord: async () => {
        if (broken.now) {
          throw new Error('status() must not append');
        }
        records += 1;
        return Promise.resolve({
          ok: true,
          value: { file: 'trade-test.jsonl', offset: records, length: 1 },
        });
      },
      archiveWritable: async () => Promise.reject(new Error('status() must not check the archive')),
      clock: { mono: clock.mono, wall: clock.wall },
      rng: () => `record-${String(records)}`,
      userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
      log: { warn: () => undefined },
    });
    expect(client.status().session).toBe('unknown');

    const [idsPart = '', query = ''] = fetched.path
      .replace('/api/trade2/fetch/', '')
      .split('?query=');
    const ids = [
      ...idsPart.split(','),
      ...Array.from({ length: 15 }, (_, i) => (i + 1).toString(16).padStart(64, '0')),
    ];
    const body = JSON.stringify(search.requestBody);
    const results = [
      await client.search({ ...call(), league: LEAGUE, body }),
      await client.fetch({
        ...call(),
        league: LEAGUE,
        queryId: decodeURIComponent(query),
        ids,
        parentId: null,
      }),
      await client.exchange({ ...call(), league: LEAGUE, body: securable(exchange.requestBody) }),
    ];
    expect(results.map((r) => r.ok)).toEqual([true, true, true]);

    broken.nextSearch = unauthorized;
    const refused = await client.search({ ...call(), league: LEAGUE, body });
    expect(refused).toMatchObject({ ok: false, error: { kind: 'trade-error', class: 'session' } });

    broken.now = true;
    const afterRefusal = client.status();
    expect(afterRefusal.session).toBe('refused');
    expect(afterRefusal.sent).toEqual({
      search: 2,
      fetch: 3,
      exchange: 1,
      leagues: 0,
      'trade-data': 0,
      history: 0,
      account: 0,
      stash: 0,
    });
    expect(afterRefusal.outcomes).toMatchObject({ ok: 5, 'trade-error': 1 });
    expect(afterRefusal.archiveDegraded).toBe(false);

    // A newly saved cookie clears the verdict until the next answer.
    client.sessionSaved();
    expect(client.status().session).toBe('unknown');

    broken.now = false;
    broken.nextSearch = search.response;
    expect((await client.search({ ...call(), league: LEAGUE, body })).ok).toBe(true);
    broken.now = true;
    expect(client.status()).toMatchObject({ session: 'ok', sent: { search: 3 } });
  });
});

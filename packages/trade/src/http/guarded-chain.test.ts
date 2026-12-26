// @layer unit. ADR-0009 through the production chain below the client: the own transport over a fake http, sent by `sendOne` (its `sendTimed`): the sent-cookie list arrives at the record's scrub. The
// daemon's local-module wrapper keeps the same answer object (its own test, `local-module-parts.test.ts`).
import { describe, expect, it } from 'vitest';
import { createFakeBank, createMemoryArchive, fakeSession } from '../client/testing.ts';
import { sendOne } from '../client/send.ts';
import { createClientState } from '../client/state.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createOwnTransport } from './own.ts';

const SESSION = 'abc123def456abc123def456abc123de';

describe('the own transport under the client', () => {
  it('a cookie echoed in the answer and named in the path is replaced in the record: the list survived the chain', async () => {
    const transport = createOwnTransport({
      identity: { id: 'own', account: null, exit: 'direct' },
      session: fakeSession(SESSION),
      contact: 'user@example.com',
      version: '0.0.0',
      http: async (_url, init) => {
        const cookie = (init.headers?.['Cookie'] ?? '').replace('POESESSID=', '');
        return Promise.resolve(new Response(`{"error":{"message":"${cookie}"}}`, { status: 400 }));
      },
    });
    const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
    const bank = createFakeBank();
    const archive = createMemoryArchive();
    await sendOne(
      {
        acquire: bank.acquire,
        observe: bank.observe,
        transport,
        session: fakeSession(SESSION),
        appendRecord: archive.append,
        state: createClientState({
          clock: clock.mono,
          archiveWritable: async () => Promise.resolve(true),
        }),
        clock: { mono: clock.mono, wall: clock.wall },
        rng: () => 'rec-1',
        userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
        log: { warn: () => undefined },
      },
      {
        kind: 'search',
        priority: 'click',
        origin: 'test',
        signal: new AbortController().signal,
        request: { method: 'POST', path: `/api/trade2/search/poe2/${SESSION}`, body: '{}' },
        league: null,
        queryId: null,
        parentId: null,
        chunk: null,
        namesOwnAccount: false,
      },
    );

    expect(archive.records[0]).toMatchObject({
      url: '/api/trade2/search/poe2/<redacted>',
      body: '{"error":{"message":"<redacted>"}}',
    });
  });
});

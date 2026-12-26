// @layer unit. ADR-0009 over S3 R20: the own transport (home's or another identity's) answers with the cookie it put on the wire,
// its answer's bytes already scrubbed of it, and the record handed to the archive holds no echo of it; an answer, path
// or body without one is recorded byte for byte.
import type { Result } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { TradeTransport, TransportRequest } from '../bank/types.ts';
import { withSent } from '../http/shared.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import { tapeAnswer } from './games.testing.ts';
import { sendOne, type SendDeps } from './send.ts';
import { createClientState } from './state.ts';
import { createFakeBank, createMemoryArchive, fakeSession, type MemoryArchive } from './testing.ts';
import type { RequestKind } from './types.ts';

const SESSION = 'abc123def456';
const OTHER = 'other0cookie9';
const SEARCH = {
  method: 'POST',
  path: '/api/trade2/search/poe2/Standard',
  body: '{"query":{}}',
} as const satisfies TransportRequest;

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

type Source = () => Promise<Result<string, 'missing'>>;

type Answer = { readonly body: (cookie: string) => Uint8Array; readonly status?: number };

/**
 * A transport doing what the own transport does (`http/own.ts`, its own test checks the wiring): reads its session at
 * send, attaches the value, answers through `withSent`. GGG's answer here is `body(the cookie sent)`.
 */
const ownOf = (id: string, session: Source, answer: Answer): TradeTransport => ({
  identity: { id, account: null, exit: id === 'own' ? 'direct' : 'proxied' },
  send: async () => {
    const read = await session();
    const cookie = read.ok ? read.value : '';
    const response = { status: answer.status ?? 400, headers: {}, body: answer.body(cookie) };
    return withSent({ ok: true, value: response }, [cookie]);
  },
});

type Run = {
  readonly transport: TradeTransport;
  readonly session?: Source;
  readonly other?: TradeTransport;
  readonly request?: TransportRequest;
  readonly kind?: RequestKind;
  readonly failAppend?: boolean;
};

const run = async (o: Run) => {
  const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
  const bank = createFakeBank();
  const archive: MemoryArchive = createMemoryArchive(o.failAppend === true ? 'fail' : 'ok');
  const warnings: unknown[] = [];
  const deps: SendDeps = {
    acquire: bank.acquire,
    observe: bank.observe,
    transport: o.transport,
    ...(o.other === undefined
      ? {}
      : { others: [o.other], choose: () => [o.other?.identity.id ?? ''] }),
    session: o.session ?? fakeSession(SESSION),
    appendRecord: archive.append,
    state: createClientState({
      clock: clock.mono,
      archiveWritable: async () => Promise.resolve(true),
    }),
    clock: { mono: clock.mono, wall: clock.wall },
    rng: () => 'rec-1',
    userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
    log: { warn: (fields) => warnings.push(fields) },
  };
  const out = await sendOne(deps, {
    kind: o.kind ?? 'search',
    priority: 'click',
    origin: 'test',
    signal: new AbortController().signal,
    request: o.request ?? SEARCH,
    league: null,
    queryId: null,
    parentId: null,
    chunk: null,
    namesOwnAccount: false,
  });
  return { archive, warnings, out };
};

describe('the record never holds the cookie the transport sent', () => {
  it('an answer echoing the cookie verbatim, JSON-escaped or URL-encoded, as text or as binary, is recorded with each echo replaced', async () => {
    const asText = await run({
      transport: ownOf('own', fakeSession(SESSION), {
        body: (c) => utf8(`{"error":{"message":"bad ${c} \\"${c}\\" ${encodeURIComponent(c)}"}}`),
      }),
    });
    const asBinary = await run({
      transport: ownOf('own', fakeSession(SESSION), {
        body: (c) => Uint8Array.of(0xff, ...utf8(` ${c} `), 0xfe),
      }),
    });

    expect(asText.archive.records[0]?.body).toBe(
      '{"error":{"message":"bad <redacted> \\"<redacted>\\" <redacted>"}}',
    );
    expect(Buffer.from(asBinary.archive.records[0]?.bodyBase64 ?? '', 'base64')).toEqual(
      Buffer.from(Uint8Array.of(0xff, ...utf8(' <redacted> '), 0xfe)),
    );
    const lines = [...asText.archive.records, ...asBinary.archive.records].map((r) =>
      JSON.stringify(r),
    );
    expect(lines.filter((line) => line.includes(SESSION))).toEqual([]);
  });

  it('a request path or body holding the sent cookie is recorded with it replaced', async () => {
    const { archive } = await run({
      transport: ownOf('own', fakeSession(SESSION), { body: () => utf8('{}') }),
      request: {
        method: 'POST',
        path: `/api/trade2/search/poe2/${SESSION}`,
        body: `{"q":"${SESSION}"}`,
      },
    });
    expect(archive.records[0]).toMatchObject({
      url: '/api/trade2/search/poe2/<redacted>',
      requestBody: '{"q":"<redacted>"}',
    });
  });

  it('an answer, a path and a body without the cookie are recorded byte for byte, binary included', async () => {
    const r3 = tapeAnswer('packages/contracts/fixtures/trade2/r3.json').body;
    const odd = Uint8Array.of(0xff, 0x61, 0xfe);
    const asText = await run({ transport: ownOf('own', fakeSession(SESSION), { body: () => r3 }) });
    const asBinary = await run({
      transport: ownOf('own', fakeSession(SESSION), { body: () => odd }),
    });

    expect(asText.archive.records[0]).toMatchObject({
      url: SEARCH.path,
      requestBody: SEARCH.body,
      body: new TextDecoder().decode(r3),
    });
    expect(asBinary.archive.records[0]?.bodyBase64).toBe(Buffer.from(odd).toString('base64'));
  });

  it("a request sent on another identity is recorded scrubbed of that identity's own cookie, home's session never read", async () => {
    let homeReads = 0;
    const home: Source = async () => {
      homeReads += 1;
      return Promise.resolve({ ok: true, value: SESSION });
    };
    const { archive } = await run({
      transport: ownOf('own', home, { body: () => utf8('{}') }),
      session: home,
      other: ownOf('other-1', fakeSession(OTHER), {
        body: (c) => utf8(`{"error":{"message":"${c}"}}`),
      }),
    });

    expect(archive.records[0]).toMatchObject({
      identity: 'other-1',
      body: '{"error":{"message":"<redacted>"}}',
    });
    expect(homeReads).toBe(0);
  });

  it('a cookie saved between the preflight and the send: the value sent is the one replaced', async () => {
    const values = ['old0value000', 'new0value111'];
    let reads = 0;
    const changing: Source = async () => {
      const value = values[Math.min(reads, 1)] ?? '';
      reads += 1;
      return Promise.resolve({ ok: true, value });
    };
    const { archive } = await run({
      transport: ownOf('own', changing, { body: (c) => utf8(`{"error":{"message":"${c}"}}`) }),
      session: changing,
    });

    expect(reads).toBe(2);
    expect(archive.records[0]?.body).toBe('{"error":{"message":"<redacted>"}}');
  });

  it('a 200 answer echoing the cookie reaches the caller scrubbed, the parsed answer a door line is built from', async () => {
    const { out } = await run({
      transport: ownOf('own', fakeSession(SESSION), {
        body: (c) => utf8(`<html>${c}</html>`),
        status: 200,
      }),
      kind: 'account',
      request: { method: 'GET', path: '/my-account', body: null },
    });

    expect(out.result.ok).toBe(true);
    expect(JSON.stringify(out.result)).not.toContain(SESSION);
  });

  it('the sent list rides the transport answer unlisted: no key, no JSON, no record, no log line carries it', async () => {
    const transport = ownOf('own', fakeSession(SESSION), { body: (c) => utf8(c) });
    const sent = await transport.send(SEARCH, new AbortController().signal);
    const failed = await run({ transport, failAppend: true });

    expect(sent.ok && Object.keys(sent.value)).toEqual(['status', 'headers', 'body']);
    expect(sent.ok && sent.value.sentSecrets).toEqual([SESSION]);
    expect(sent.ok && JSON.stringify(sent.value)).not.toContain('sentSecrets');
    const written = JSON.stringify([failed.archive.attempts, failed.warnings]);
    expect(failed.warnings).toHaveLength(1);
    expect(written).not.toContain(SESSION);
    expect(written).not.toContain('sentSecrets');
  });
});

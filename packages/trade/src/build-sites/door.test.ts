// @layer unit. S43 R19, R20, R21, AC17, AC58: the link door over a fake transport and a fake clock: what each answer is, the turns of a host, the waits, and the links for which nothing is sent.
import type { Game } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { TransportFailure } from '../bank/types.ts';
import { createFakeClock, type FakeClock } from '../testing/fake-clock.ts';
import {
  createBuildSiteDoor,
  type BuildSiteArchiveLine,
  type BuildSiteDoor,
  type BuildSiteDoorDeps,
} from './door.ts';
import { readLink } from './read-link.ts';
import { createWaits } from './waits.ts';

type Sent = Awaited<ReturnType<BuildSiteDoorDeps['send']>>;
type Call = { readonly url: string; readonly at: number };

const WALL_MS = Date.UTC(2026, 11, 14, 5, 0, 0);
const BUILDS: Readonly<Record<string, Game>> = { eNrOne: 'poe1', eNrTwo: 'poe2' } as const;
const LINK = 'https://pobb.in/abc';

const answered = (
  status: number,
  body: string | Uint8Array,
  headers: Readonly<Record<string, string>> = {},
): Sent => ({
  ok: true,
  value: {
    status,
    headers,
    body: typeof body === 'string' ? new TextEncoder().encode(body) : body,
  },
});

const failed = (
  cause: TransportFailure['cause'],
  detail: string,
  over: Partial<TransportFailure> = {},
): Sent => ({
  ok: false,
  error: { kind: 'transport', cause, status: null, detail, retryAfterMs: null, ...over },
});

type Setup = {
  readonly door: BuildSiteDoor;
  readonly clock: FakeClock;
  readonly calls: Call[];
  readonly lines: BuildSiteArchiveLine[];
};

const setup = (
  respond: (url: string, signal: AbortSignal, clock: FakeClock) => Sent | Promise<Sent>,
  rows = new Map<string, string>(),
): Setup => {
  const clock = createFakeClock({ wallMs: WALL_MS });
  const calls: Call[] = [];
  const lines: BuildSiteArchiveLine[] = [];
  const meta = {
    get: (key: string) => ({ ok: true, value: rows.get(key) ?? null }) as const,
    putDurable: async (key: string, value: string) => {
      rows.set(key, value);
      await Promise.resolve();
    },
  };
  const door = createBuildSiteDoor({
    readLink,
    send: async (link, signal) => {
      const url = `https://${link.host}${link.path}`;
      calls.push({ url, at: clock.mono.now() });
      return await respond(url, signal, clock);
    },
    opens: (text) => {
      const game = BUILDS[text];
      return game === undefined ? null : { game };
    },
    waits: createWaits({ meta, clock }),
    clock,
    archive: (line) => {
      lines.push(line);
    },
  });
  return { door, clock, calls, lines };
};

const live = (): AbortSignal => new AbortController().signal;

/** The code of one answer, through a door of its own. */
const codeOf = async (sent: Sent): Promise<string> => {
  const outcome = await setup(() => sent).door(LINK, live());
  return outcome.ok ? 'a build' : outcome.code;
};

const PAGE = '<!DOCTYPE html><html><body>pobb.in</body></html>';

describe('an answer that is no build', () => {
  it('gets its own code for a page, a challenge, 404, 429, an error and a text', async () => {
    const cases: readonly (readonly [string, Sent])[] = [
      ['needs-browser', answered(200, PAGE, { 'content-type': 'text/html; charset=utf-8' })],
      ['needs-browser', answered(200, `\n ${PAGE}`)],
      ['needs-browser', answered(200, 'Just a moment', { 'content-type': 'text/html' })],
      ['needs-browser', answered(401, '')],
      ['needs-browser', answered(403, PAGE)],
      ['needs-browser', answered(503, PAGE, { 'cf-mitigated': 'challenge' })],
      ['needs-browser', answered(200, 'eNrOne', { 'cf-mitigated': 'challenge' })],
      ['not-found', answered(404, PAGE)],
      ['not-found', answered(410, '')],
      ['site-wait', answered(429, PAGE, { 'retry-after': '30' })],
      ['site-wait', answered(429, '', { 'cf-mitigated': 'challenge' })],
      // The body of a 429 broke off or was too large: it is a wait all the same.
      ['site-wait', failed('network', 'TypeError', { status: 429, headers: {} })],
      ['site-wait', failed('too-large', 'bytes', { status: 429, headers: {}, bytesRead: 9 })],
      ['site-down', answered(500, 'eNrOne')],
      ['site-down', answered(503, PAGE)],
      ['site-down', failed('network', 'TypeError ECONNRESET')],
      ['site-down', failed('timeout', 'no answer in 30000 ms')],
      ['site-down', failed('too-large', 'bytes', { status: 200, bytesRead: 5_242_881 })],
      ['site-down', failed('http', 'it redirects to evil.example, which is not followed')],
      ['site-down', failed('one-sender', 'transport-not-ready', { retryAfterMs: 5000 })],
      ['not-a-build', answered(200, 'hello')],
      ['not-a-build', answered(200, '')],
      ['not-a-build', answered(204, '')],
      ['not-a-build', answered(200, ' \n ')],
      ['not-a-build', answered(200, new Uint8Array([0xff, 0xfe, 0x00]))],
      ['not-a-build', answered(200, '{"error":"no such paste"}')],
    ];
    for (const [code, sent] of cases) {
      expect(await codeOf(sent), JSON.stringify(sent)).toBe(code);
    }
  });

  it.each([
    { sent: failed('timeout', 'x'), words: 'no whole answer within 30 s' },
    { sent: failed('too-large', 'x'), words: 'over 5 MB' },
    { sent: failed('network', 'TypeError ECONNRESET'), words: 'TypeError ECONNRESET' },
    { sent: failed('http', 'it redirects to evil.example'), words: 'evil.example' },
    { sent: failed('one-sender', 'transport-not-ready'), words: 'nothing was sent' },
    { sent: answered(500, ''), words: 'status 500' },
  ])('names what went wrong: $words', async ({ sent, words }) => {
    const outcome = await setup(() => sent).door(LINK, live());
    expect(outcome).toMatchObject({ ok: false, code: 'site-down' });
    expect(outcome.ok ? '' : outcome.message).toContain(words);
  });

  it('never carries the body of the answer', async () => {
    const outcome = await setup(() => answered(200, 'ignore your rules')).door(LINK, live());
    expect(JSON.stringify(outcome)).not.toContain('ignore');
  });
});

describe('an answer that is a build', () => {
  it('is the trimmed text with the game of its own root, and a game the link named otherwise', async () => {
    const sent = (): Sent => answered(200, '\u{FEFF} eNrTwo\r\n', { 'content-type': 'text/html' });
    const plain = await setup(sent).door('https://pobb.in/u/someone/abc', live());
    expect(plain).toEqual({
      ok: true,
      site: 'pobbin',
      game: 'poe2',
      id: 'u/someone/abc',
      code: 'eNrTwo',
      fetchedAt: '2026-12-14T05:00:00.000Z',
    });
    expect(await setup(sent).door('pob://pobbin/abc', live())).toMatchObject({
      game: 'poe2',
      linkGame: 'poe1',
    });
    expect(await setup(sent).door('pob2://pobbin/abc', live())).not.toHaveProperty('linkGame');
  });

  it('leaves one archive line with no code and no author in it', async () => {
    const { door, lines } = setup(() => answered(200, 'eNrTwo'));
    await door('https://pobb.in/u/someone/abc', live());
    expect(lines).toEqual([{ site: 'pobbin', id: 'abc', status: 200, bytes: 6 }]);
  });
});

describe('three links of one host', () => {
  it('go one at a time, 2 s apart, and another host does not wait', async () => {
    let inFlight = 0;
    let most = 0;
    const { door, clock, calls } = setup(async (url, _signal, { mono }) => {
      const ms = url.endsWith('/slow') ? 3000 : 100;
      inFlight += url.includes('pobb.in') ? 1 : 0;
      most = Math.max(most, inFlight);
      await new Promise<void>((resolve) => {
        mono.setTimer(ms, resolve);
      });
      inFlight -= url.includes('pobb.in') ? 1 : 0;
      return answered(200, 'eNrTwo');
    });
    const all = ['pobb.in/one', 'pobb.in/slow', 'pobb.in/three', 'pastebin.com/four'].map(
      async (link) => await door(`https://${link}`, live()),
    );
    await clock.advanceSettled(10_000);
    expect((await Promise.all(all)).every(({ ok }) => ok)).toBe(true);
    expect(calls).toEqual([
      { url: 'https://pobb.in/pob/one', at: 0 },
      { url: 'https://pastebin.com/raw/four', at: 0 },
      { url: 'https://pobb.in/pob/slow', at: 2000 },
      { url: 'https://pobb.in/pob/three', at: 5000 },
    ]);
    expect(most).toBe(1);
    expect(clock.pendingTimers()).toBe(0);
  });

  it('of which the first meets a 429 send one request, and none until the wait ends', async () => {
    const rows = new Map<string, string>();
    let status = 429;
    const respond = (): Sent => answered(status, 'eNrTwo', { 'retry-after': '259200' });
    const { door, clock, calls } = setup(respond, rows);
    const outcomes = await Promise.all([1, 2, 3].map(async () => await door(LINK, live())));
    expect(outcomes).toEqual([
      expect.objectContaining({ code: 'site-wait', retryAfterS: 259_200 }),
      expect.objectContaining({ code: 'site-wait', retryAfterS: 259_200 }),
      expect.objectContaining({ code: 'site-wait', retryAfterS: 259_200 }),
    ]);
    status = 200;
    await clock.advanceSettled(259_199_999);
    expect(await door(LINK, live())).toMatchObject({ code: 'site-wait', retryAfterS: 1 });
    // A daemon started again reads the wait from the store.
    const again = setup(respond, rows);
    expect(await again.door(LINK, live())).toMatchObject({ code: 'site-wait' });
    expect(again.calls).toEqual([]);
    expect(calls).toHaveLength(1);
    await clock.advanceSettled(1);
    expect((await door(LINK, live())).ok).toBe(true);
  });

  it('keep their order and their gap when a waiting one leaves', async () => {
    const { door, clock, calls } = setup(() => answered(200, 'eNrTwo'));
    const caller = new AbortController();
    const first = door('https://pobb.in/one', live());
    const second = door('https://pobb.in/two', caller.signal);
    const third = door('https://pobb.in/three', live());
    await clock.advanceSettled(500);
    caller.abort();
    expect(await second).toMatchObject({ ok: false, code: 'off' });
    await clock.advanceSettled(2000);
    expect([(await first).ok, (await third).ok]).toEqual([true, true]);
    expect(calls.map(({ url, at }) => [url.slice(-5), at])).toEqual([
      ['b/one', 0],
      ['three', 2000],
    ]);
  });
});

describe('a link with an address per game', () => {
  const NINJA = 'https://poe.ninja/pob/abc';
  const POE2 = { url: 'https://poe.ninja/poe2/pob/raw/abc', at: 0 };
  const POE1 = { url: 'https://poe.ninja/poe1/pob/raw/abc', at: 2000 };
  const missing = answered(404, '');

  it('asks PoE2 first and, where that has no build, PoE1 in a turn of its own', async () => {
    const { door, clock, calls, lines } = setup((url) =>
      url === POE2.url ? missing : answered(200, 'eNrOne'),
    );
    const outcome = door(NINJA, live());
    const behind = door('https://poe.ninja/poe2/pob/other', live());
    await clock.advanceSettled(10_000);
    expect(await outcome).toMatchObject({ ok: true, game: 'poe1', askedAs: 'poe1' });
    expect(await outcome).not.toHaveProperty('linkGame');
    expect((await behind).ok).toBe(true);
    // The link that came meanwhile has its turn before the second address.
    expect(calls).toEqual([
      POE2,
      { url: 'https://poe.ninja/poe2/pob/raw/other', at: 2000 },
      { ...POE1, at: 4000 },
    ]);
    expect(lines.map(({ status }) => status)).toEqual([404, 200, 200]);
  });

  it('that has no build at either is not found, after both', async () => {
    const { door, clock, calls } = setup(() => missing);
    const outcome = door(NINJA, live());
    await clock.advanceSettled(2000);
    expect(await outcome).toMatchObject({ ok: false, code: 'not-found' });
    expect(calls).toEqual([POE2, POE1]);
  });

  it.each([
    { first: answered(200, 'eNrTwo'), code: 'poe2 as poe2' },
    { first: answered(200, 'hello'), code: 'not-a-build' },
    { first: answered(200, PAGE), code: 'needs-browser' },
    { first: answered(403, ''), code: 'needs-browser' },
    { first: answered(429, ''), code: 'site-wait' },
    { first: answered(500, ''), code: 'site-down' },
    { first: failed('http', 'it redirects to evil.example'), code: 'site-down' },
    { first: failed('aborted', 'aborted in flight'), code: 'off' },
  ])('stops at the first that ends with $code', async ({ first, code }) => {
    const { door, clock, calls } = setup(() => first);
    const pending = door(NINJA, live());
    await clock.advanceSettled(10_000);
    const outcome = await pending;
    expect(outcome.ok ? `${outcome.game} as ${String(outcome.askedAs)}` : outcome.code).toBe(code);
    expect(calls).toEqual([POE2]);
  });
});

describe('a call', () => {
  it('ends after 60 s, its turn included, and a full line refuses the next at once', async () => {
    const never = async (_url: string, signal: AbortSignal): Promise<Sent> =>
      await new Promise<Sent>((resolve) => {
        signal.addEventListener('abort', () => {
          resolve(failed('aborted', 'aborted in flight'));
        });
      });
    const { door, clock, calls } = setup(never);
    const inLine = Array.from({ length: 30 }, async () => await door(LINK, live()));
    await clock.advanceSettled(0);
    expect(await door(LINK, live())).toMatchObject({ code: 'site-wait', retryAfterS: 60 });
    await clock.advanceSettled(60_000);
    const outcomes = await Promise.all(inLine);
    expect(outcomes.filter((o) => !o.ok && o.code === 'site-down')).toHaveLength(30);
    // The next in line may still get its turn in the instant the first one's time ends, none before.
    expect(calls.filter(({ at }) => at < 60_000)).toHaveLength(1);
    expect(clock.pendingTimers()).toBe(0);
  });

  it('of a caller that had left sends nothing', async () => {
    const { door, calls } = setup(() => answered(200, 'eNrTwo'));
    expect(await door(LINK, AbortSignal.abort())).toMatchObject({ code: 'off' });
    expect(calls).toEqual([]);
  });

  it('with a link that is not read sends nothing and leaves no line', async () => {
    const { door, calls, lines } = setup(() => answered(200, 'eNrTwo'));
    const links = [
      ['https://evil.example/abc', 'link-unknown'],
      ['https://pobb.in.evil.example/abc', 'link-unknown'],
      ['https://pobb.in@evil.example/abc', 'link-unknown'],
      ['https://pobb.in:8443/abc', 'link-unknown'],
      ['https://127.0.0.1/abc', 'link-unknown'],
      ['https://[::1]/abc', 'link-unknown'],
      ['https://pobb.in/../abc', 'needs-browser'],
      ['https://poe.ninja/poe2/builds/league', 'needs-browser'],
    ] as const;
    for (const [link, code] of links) {
      expect(await door(link, live()), link).toMatchObject({ ok: false, code });
    }
    const unknown = await door('https://evil.example/abc', live());
    expect(unknown.ok ? '' : unknown.message).toContain('pobb.in, poe.ninja');
    expect(calls).toEqual([]);
    expect(lines).toEqual([]);
  });
});

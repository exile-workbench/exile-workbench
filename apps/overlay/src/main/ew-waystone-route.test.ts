// @layer module. S20 R32, AC28: the page's ask about a waystone goes through main to the daemon with the token and no Origin, ends with the page's hang-up, and a foreign page reaches nothing.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { aptServer, MAIN_PORT, requestOf } from '../../test/apt-server.ts';
import { clientOnFake } from '../../test/fake-daemon-client.ts';
import { startFakeDaemon, type FakeHandler, type FakeRequest } from '../../test/fake-daemon.ts';
import { attachEwRoutes } from './ew-routes.ts';

const DAEMON_ROUTE = 'POST /pob/waystone';
const DANGERS_ROUTE = 'GET /pob/waystone/dangers';
const DANGERS = '/ew/waystone/dangers';
const URL_PATH = '/ew/waystone';
const BODY = '{"itemText":"Item Class: Waystones"}';
const ANSWER = { status: 200, body: '{"status":"unidentified"}' } as const;
const OWN = `http://127.0.0.1:${String(MAIN_PORT)}`;

describe('/ew/waystone', () => {
  const closes: (() => Promise<void>)[] = [];
  afterEach(async () => {
    await Promise.all(closes.splice(0).map(async (close) => close()));
  });

  const rig = async (answer: FakeHandler = () => ANSWER, route: string = DAEMON_ROUTE) => {
    const asked: FakeRequest[] = [];
    const fake = await startFakeDaemon({
      [route]: async (request) => {
        asked.push(request);
        return answer(request);
      },
    });
    const { client, close } = clientOnFake(fake);
    closes.push(close);
    const server = aptServer();
    const lines: string[] = [];
    attachEwRoutes(server, {
      daemon: async () => Promise.resolve({ kind: 'running', client }),
      log: (line) => lines.push(line),
    });
    return { asked, server, lines };
  };

  it("carries the page's body to the daemon and its answer back, with no Origin and no item in the log", async () => {
    const { asked, server, lines } = await rig();
    const headers = { 'content-type': 'application/json', origin: OWN };
    const reply = await server.ask({ method: 'POST', url: URL_PATH, body: BODY, headers });

    expect([reply.status, reply.body]).toEqual([200, ANSWER.body]);
    expect(asked.map(({ body, headers: sent }) => [body, sent.origin])).toEqual([
      [BODY, undefined],
    ]);
    expect(lines).toEqual(['ew: POST /ew/waystone -> 200']);
  });

  it('carries the dangers of the build to its own page alone, and logs no answered read (S6 R53)', async () => {
    const answers = [200, 500];
    const { asked, server, lines } = await rig(
      () => ({ status: answers.shift() ?? 200, body: '{"status":"no-build"}' }),
      DANGERS_ROUTE,
    );
    const foreign = { origin: 'https://example.com' };
    const replies = [
      await server.ask({ method: 'GET', url: DANGERS }),
      await server.ask({ method: 'GET', url: DANGERS }),
      await server.ask({ method: 'GET', url: DANGERS, headers: foreign }),
      await server.ask({ method: 'POST', url: DANGERS, body: '{}' }),
    ];

    expect(replies.map(({ status }) => status)).toEqual([200, 500, 403, 405]);
    expect(replies[0]?.body).toBe('{"status":"no-build"}');
    expect(asked).toHaveLength(2);
    expect(lines).toEqual([
      'ew: GET /ew/waystone/dangers -> 500',
      'ew: GET /ew/waystone/dangers -> 403',
      'ew: POST /ew/waystone/dangers -> 405',
    ]);
  });

  it('refuses a foreign page and a GET', async () => {
    const { asked, server } = await rig();
    const foreign = { origin: 'https://example.com' };
    const replies = [
      await server.ask({ method: 'POST', url: URL_PATH, body: BODY, headers: foreign }),
      await server.ask({ method: 'GET', url: URL_PATH }),
    ];

    expect(replies.map(({ status }) => status)).toEqual([403, 405]);
    expect(asked).toEqual([]);
  });

  it("ends the daemon's ask when the page hangs up", async () => {
    const { asked, server } = await rig(async ({ hungUp }) => hungUp.then(() => ANSWER));
    const closing: (() => void)[] = [];
    const end = vi.fn();
    server.emit(requestOf({ method: 'POST', url: URL_PATH, body: BODY }), {
      writeHead: () => undefined,
      end,
      on: (_event, listener) => closing.push(listener),
      writableFinished: false,
    });
    await vi.waitFor(() => {
      expect(asked).toHaveLength(1);
    });
    for (const close of closing) {
      close();
    }

    // The fake answers only after its caller left.
    await expect(asked[0]?.hungUp).resolves.toBeUndefined();
    expect(end).not.toHaveBeenCalled();
  });
});

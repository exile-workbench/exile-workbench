// @layer unit. S17 R24, AC24: EE2's three price reads under /proxy/api.exiledexchange2.dev/ answered by main and the daemon client, never by the host; a fake daemon client.
import { describe, expect, it } from 'vitest';
import type { DaemonClient } from '../daemon-client/client.ts';
import type { EwDaemon } from '../ew-routes.ts';
import { ee2Read } from './ee2-reads.ts';

type Answer = Awaited<ReturnType<DaemonClient['ninjaEe2']>>;

const UNAVAILABLE = '{"ok":false,"reason":"no-pass","error":"no stored pass yet"}';

const answer = (status: number, body: string): Answer => ({
  kind: 'answer',
  status,
  body,
  contentType: 'application/json; charset=utf-8',
  retryAfter: null,
  rateHeaders: {},
});

/** A running daemon whose ninjaEe2 answers `reply`, every asked path recorded. */
const running = (asked: string[], reply: (path: string) => Answer): (() => Promise<EwDaemon>) => {
  const client: Pick<DaemonClient, 'price' | 'status' | 'ninjaEe2'> = {
    price: async () => Promise.reject(new Error('not asked')),
    status: async () => Promise.reject(new Error('not asked')),
    ninjaEe2: async (path) => {
      asked.push(path);
      return Promise.resolve(reply(path));
    },
  };
  return async () => Promise.resolve({ kind: 'running', client });
};

const textOf = (a: Awaited<ReturnType<typeof ee2Read>>): string => a.body;

describe('ee2 reads', () => {
  it('item-drop.json answers [] with no daemon call, namespaceMap.json and the overview reach ninjaEe2, standard becomes Standard, an undecodable or foreign path 403, POST 405, an unreachable daemon 502 ee2 prices, and a daemon 503 passes through', async () => {
    const asked: string[] = [];
    const daemon = running(asked, (path) =>
      path.includes('Dawn') ? answer(503, UNAVAILABLE) : answer(200, `{"for":"${path}"}`),
    );

    const drop = await ee2Read('GET', 'proxy/data/item-drop.json?v=3', daemon);
    expect([drop.status, drop.headers['content-type'], textOf(drop)]).toEqual([
      200,
      'application/json',
      '[]',
    ]);
    expect(asked).toEqual([]);

    const map = await ee2Read('GET', 'proxy/data/namespaceMap.json', daemon);
    const rites = await ee2Read('GET', 'proxy/Forbidden%20Rites/overviewData.json?x=1', daemon);
    const standard = await ee2Read('GET', 'proxy/standard/overviewData.json', daemon);
    const hardcore = await ee2Read('GET', 'proxy/hardcore/overviewData.json', daemon);
    expect(asked).toEqual([
      'namespace-map',
      'overview?league=Forbidden%20Rites',
      'overview?league=Standard',
      'overview?league=Hardcore',
    ]);
    expect([map.status, map.headers['content-type'], textOf(map)]).toEqual([
      200,
      'application/json; charset=utf-8',
      '{"for":"namespace-map"}',
    ]);
    expect([rites.status, standard.status, hardcore.status]).toEqual([200, 200, 200]);

    const refused = await Promise.all(
      [
        'proxy/%E0%A4%A/overviewData.json',
        'proxy/data/item-drop.json.bak',
        'proxy/a/b/overviewData.json',
        'proxy/data/other.json',
        'proxy//overviewData.json',
        'other/data/item-drop.json',
      ].map(async (rest) => ee2Read('GET', rest, daemon)),
    );
    expect(refused.map((a) => [a.status, a.headers['content-type']])).toEqual(
      Array.from({ length: 6 }, () => [403, 'text/plain; charset=utf-8']),
    );
    const post = await ee2Read('POST', 'proxy/data/item-drop.json', daemon);
    expect(post.status).toBe(405);
    expect(asked).toHaveLength(4);

    const dawn = await ee2Read('GET', 'proxy/Dawn/overviewData.json', daemon);
    expect([dawn.status, dawn.headers['content-type'], textOf(dawn)]).toEqual([
      503,
      'application/json; charset=utf-8',
      UNAVAILABLE,
    ]);

    const down = running([], () => ({ kind: 'unreachable', cause: 'connect ECONNREFUSED' }));
    const noToken = running([], () => ({ kind: 'no-token', cause: 'ENOENT' }));
    const failed = async (): Promise<EwDaemon> =>
      Promise.resolve({ kind: 'failed', reason: 'daemon.port-in-use' });
    const failures = await Promise.all(
      [down, noToken, failed].map(async (d) => ee2Read('GET', 'proxy/data/namespaceMap.json', d)),
    );
    expect(failures.map((a) => [a.status, a.headers['content-type'], textOf(a)])).toEqual([
      [502, 'text/plain; charset=utf-8', 'ee2 prices: connect ECONNREFUSED'],
      [502, 'text/plain; charset=utf-8', 'ee2 prices: ENOENT'],
      [502, 'text/plain; charset=utf-8', 'ee2 prices: daemon unavailable: daemon.port-in-use'],
    ]);
  });
});

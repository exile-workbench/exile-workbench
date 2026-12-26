// @layer unit. S16 R41, R42 (amendment of 09.12.2026): the panel's league door: the watch from /ew/status, a Switch done
// only once /status names the league, a refused one keeping the old league named. Fake main, no socket.
import type { LeagueWatch } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { DoorFetch } from './adapter.ts';
import { readLeagueWatch, switchLeague } from './league-door.ts';

const watch = (configured: string): LeagueWatch => ({
  configured,
  list: 'known',
  listed: true,
  offered: configured === 'Forbidden Rites' ? 'Conquerors of Wraeclast' : null,
  dismissed: false,
  readAtMs: 1,
  unknownSinceMs: null,
  error: null,
});

const statusBody = (poe2: LeagueWatch): string =>
  JSON.stringify({
    ok: true,
    version: '0.1.0',
    revision: 'r',
    protocol: 1,
    uptimeMs: 1,
    ready: true,
    config: { port: 17860, poe2League: poe2.configured, accountName: '' },
    session: true,
    store: null,
    modules: [],
    workers: [],
    ninja: null,
    liquidity: null,
    budget: null,
    paused: null,
    game: { running: null, reportedAtMs: null },
    contracts: { violations: {} },
    leagues: { poe1: watch(''), poe2 },
  });

const REFUSED = '{"code":"conflict","message":"the league list is unknown, nothing was changed"}';

const mainOf = (o: { readonly switchStatus: number; readonly after: string }) => {
  const state = { poe2: watch('Forbidden Rites') };
  const posted: string[] = [];
  const fetch: DoorFetch = async (path, init) => {
    if (path === '/ew/league') {
      posted.push(init.body ?? '');
      if (o.switchStatus === 200) {
        state.poe2 = watch(o.after);
      }
      const body = o.switchStatus === 200 ? '{"ok":true}' : REFUSED;
      return Promise.resolve({ status: o.switchStatus, text: async () => Promise.resolve(body) });
    }
    return Promise.resolve({
      status: 200,
      text: async () => Promise.resolve(statusBody(state.poe2)),
    });
  };
  return { fetch, posted };
};

describe('league door', () => {
  it('reads the game watch from /ew/status', async () => {
    const { fetch } = mainOf({ switchStatus: 200, after: 'x' });
    expect(await readLeagueWatch(fetch, 'poe2')).toMatchObject({
      configured: 'Forbidden Rites',
      offered: 'Conquerors of Wraeclast',
    });
  });

  it('a Switch posts one league action and ends switched once /status names the league', async () => {
    const { fetch, posted } = mainOf({ switchStatus: 200, after: 'Conquerors of Wraeclast' });
    const done = await switchLeague(fetch, { game: 'poe2', league: 'Conquerors of Wraeclast' });
    expect(posted).toEqual([
      '{"action":"switch","game":"poe2","league":"Conquerors of Wraeclast"}',
    ]);
    expect(done.phase).toEqual({ kind: 'switched', league: 'Conquerors of Wraeclast' });
  });

  it('a refused Switch fails with the daemon reason and the old league still configured', async () => {
    const { fetch } = mainOf({ switchStatus: 409, after: 'x' });
    const done = await switchLeague(fetch, { game: 'poe2', league: 'Conquerors of Wraeclast' });
    expect(done.phase).toEqual({
      kind: 'failed',
      league: 'Conquerors of Wraeclast',
      reason: 'the league list is unknown, nothing was changed',
    });
    expect(done.watch?.configured).toBe('Forbidden Rites');
  });

  it('an Ok answer whose /status still names the old league is a failure, never a silent success', async () => {
    const { fetch } = mainOf({ switchStatus: 200, after: 'Forbidden Rites' });
    const done = await switchLeague(fetch, { game: 'poe2', league: 'Conquerors of Wraeclast' });
    expect(done.phase).toMatchObject({
      kind: 'failed',
      reason: 'the daemon still names the old league',
    });
  });
});

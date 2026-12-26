// @layer module. S34 R10 (AC10, D-S34-5, D-S34-7): GET /v1/status is /status plus config.league and the strict agent
// member, behind the token; the old PoB client's presence read decides running or idle from its game member.
import { AgentStatusV1Schema, StatusSchema, type Status } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { HOST, POE1_LEAGUE, serveAgent } from './agent.testing.ts';

/** The old PoB client `services/aptClient.ts:584-605` (gamePresenceFrom), the decision over a body it read. */
const presenceOf = (
  body: {
    readonly game?: { readonly running?: boolean | null; readonly reportedAtMs?: number | null };
  },
  nowMs: number,
): 'running' | 'idle' | 'unknown' => {
  const game = body.game;
  if (
    game === undefined ||
    typeof game.running !== 'boolean' ||
    typeof game.reportedAtMs !== 'number'
  ) {
    return 'unknown';
  }
  const ageMs = nowMs - game.reportedAtMs;
  if (ageMs < -5_000 || ageMs > 180_000) {
    return 'unknown';
  }
  return game.running ? 'running' : 'idle';
};

describe('GET /v1/status', () => {
  it('it parses under AgentStatusV1Schema, equals /status member for member, config.league is trade.poe1League, agent.cap is null, no egress-list member, the character members read 0 and 20 with no peer, and no token answers 401', async () => {
    const served = await serveAgent();
    const plain = StatusSchema.parse((await served.call({ method: 'GET', url: '/status' })).json());
    const v1Answer = await served.call({ method: 'GET', url: '/v1/status' });
    const bare = await served.app.inject({
      method: 'GET',
      url: '/v1/status',
      headers: { host: HOST },
    });
    const v1 = AgentStatusV1Schema.parse(v1Answer.json());

    const { config, agent, ...rest } = v1;
    const { league, ...plainConfig } = config;
    const expected: Status = { ...rest, config: plainConfig, agent };
    expect(v1Answer.statusCode).toBe(200);
    expect(plain).toEqual(expected);
    expect(league).toBe(POE1_LEAGUE);
    expect(agent).toEqual({
      searchesThisHour: 0,
      fetchesThisHour: 0,
      cap: null,
      fetchCap: null,
      characterCallsThisHour: 0,
      characterCap: 20,
    });
    // D-S34-5: the strict schema above refuses any member outside the contract, an egress list included.
    expect(v1Answer.json()).toEqual(v1);
    expect([bare.statusCode, bare.json()]).toEqual([
      401,
      { ok: false, error: 'missing or wrong X-APT-Token' },
    ]);
    await served.app.close();
  });

  it('/status leaves agent out when the agent module did not register, every other member unchanged', async () => {
    const served = await serveAgent({ without: ['agent'] });
    const plain = StatusSchema.parse((await served.call({ method: 'GET', url: '/status' })).json());
    expect(Object.hasOwn(plain, 'agent')).toBe(false);
    // No agent module: no /v1 scope, the root's 404.
    expect((await served.call({ method: 'GET', url: '/v1/status' })).statusCode).toBe(404);
    await served.app.close();
  });
});

describe('the old PoB client presence', () => {
  it('gamePresenceFrom over this body answers running or idle as Status.game says', async () => {
    const served = await serveAgent();
    const v1 = AgentStatusV1Schema.parse(
      (await served.call({ method: 'GET', url: '/v1/status' })).json(),
    );
    const at = 1_800_000_000_000;
    expect(presenceOf(v1, at)).toBe('unknown');
    expect(presenceOf({ ...v1, game: { running: true, reportedAtMs: at - 1_000 } }, at)).toBe(
      'running',
    );
    expect(presenceOf({ ...v1, game: { running: false, reportedAtMs: at - 1_000 } }, at)).toBe(
      'idle',
    );
    await served.app.close();
  });
});

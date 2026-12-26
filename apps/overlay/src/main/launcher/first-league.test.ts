// @layer unit. S16 R9, R25, AC11, AC12, AC27: the first-start fill reads /status and the trade section, fills an empty league from GGG's first league and an absent own account from the session, in one PUT, and logs one line per failure. Fake daemon client.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { DaemonClient } from '../daemon-client/client.ts';
import { fillFirstStart, type FillClient } from './first-league.ts';

type Answer = Awaited<ReturnType<DaemonClient['status']>>;

const LEAGUES = readFixture('apps/overlay/src/main/launcher/fixtures/leagues-r1.json');
const CONTACT = 'me@example.com';

const answer = (status: number, body: string): Answer => ({
  kind: 'answer',
  status,
  body,
  contentType: 'application/json',
  retryAfter: null,
  rateHeaders: {},
});
const UNREACHABLE = {
  kind: 'unreachable',
  cause: 'connect ECONNREFUSED',
} as const satisfies Answer;
const ACCOUNT = answer(200, '{"ok":true,"account":"Exile#1234"}');
const PUT_OK = answer(200, '{"ok":true,"restartNeeded":true}');

type Script = {
  readonly league: string;
  readonly trade: Readonly<Record<string, unknown>>;
  readonly leagues?: Answer;
  readonly account?: Answer;
  readonly put?: Answer;
};

const world = (script: Script) => {
  const calls: string[] = [];
  const puts: { readonly section: string; readonly body: unknown }[] = [];
  const lines: string[] = [];
  const client: FillClient = {
    status: async () => {
      calls.push('status');
      const body = { protocol: 1, ready: true, config: { poe2League: script.league } };
      return Promise.resolve(answer(200, JSON.stringify(body)));
    },
    settings: async () => {
      calls.push('settings');
      const section = { name: 'trade', schema: null, value: script.trade, restartNeeded: true };
      return Promise.resolve(answer(200, JSON.stringify({ ok: true, sections: [section] })));
    },
    leagues: async () => {
      calls.push('leagues');
      return Promise.resolve(script.leagues ?? answer(200, LEAGUES));
    },
    trade: async () => {
      calls.push('trade');
      return Promise.resolve(UNREACHABLE);
    },
    account: async () => {
      calls.push('account');
      return Promise.resolve(script.account ?? ACCOUNT);
    },
    putSettings: async (section, body) => {
      calls.push('putSettings');
      puts.push({ section, body });
      return Promise.resolve(script.put ?? PUT_OK);
    },
  };
  const run = async () => fillFirstStart({ client, game: 'poe2', log: (line) => lines.push(line) });
  return { run, calls, puts, lines };
};

describe('first league', () => {
  it('an empty poe2League with the leagues-r1.json body writes trade with Forbidden Rites and contact and ownAccounts unchanged, and a named league calls neither leagues nor putSettings', async () => {
    const empty = world({ league: '', trade: { contact: CONTACT, ownAccounts: ['Me#1234'] } });
    expect(await empty.run()).toEqual({
      kind: 'written',
      league: 'Forbidden Rites',
      account: null,
      restartNeeded: true,
    });
    expect(empty.puts).toEqual([
      {
        section: 'trade',
        body: { contact: CONTACT, ownAccounts: ['Me#1234'], poe2League: 'Forbidden Rites' },
      },
    ]);
    expect(empty.calls).not.toContain('account');

    const named = world({ league: 'Dawn', trade: { contact: CONTACT, ownAccounts: ['Me#1234'] } });
    expect(await named.run()).toEqual({ kind: 'kept' });
    expect(named.calls).toEqual(['status', 'settings']);
  });

  it('S16 A2: a list with Standard listed first fills the first challenge league, the chooser the daemon league watch uses', async () => {
    const leagues = answer(
      200,
      JSON.stringify({
        result: [
          { id: 'Standard', realm: 'poe2', text: 'Standard' },
          { id: 'Conquerors of Wraeclast', realm: 'poe2', text: 'Conquerors of Wraeclast' },
        ],
      }),
    );
    const empty = world({
      league: '',
      trade: { contact: CONTACT, ownAccounts: ['Me#1234'] },
      leagues,
    });
    expect(await empty.run()).toMatchObject({ kind: 'written', league: 'Conquerors of Wraeclast' });
  });
});

describe('first league failures', () => {
  it('429, unreachable, an empty result, a schema violation and a PUT 400 write nothing further and log one first league not set line each', async () => {
    const trade = { contact: CONTACT, ownAccounts: ['Me#1234'] };
    const cases: readonly Script[] = [
      {
        league: '',
        trade,
        leagues: answer(429, '{"error":{"code":3,"message":"Rate limit exceeded"}}'),
      },
      { league: '', trade, leagues: UNREACHABLE },
      { league: '', trade, leagues: answer(200, '{"result":[]}') },
      { league: '', trade, leagues: answer(200, '{"result":[{"id":7}]}') },
      { league: '', trade, put: answer(400, '{"code":"bad_request","message":"no"}') },
    ];
    const outcomes = [];
    for (const script of cases) {
      const run = world(script);
      const result = await run.run();
      outcomes.push({
        kind: result.kind,
        puts: run.puts.length,
        lines: run.lines.filter((line) => line.startsWith('launcher: first league not set: '))
          .length,
        other: run.lines.filter((line) => !line.startsWith('launcher: first league not set: ')),
      });
    }
    expect(outcomes).toEqual([
      { kind: 'failed', puts: 0, lines: 1, other: [] },
      { kind: 'failed', puts: 0, lines: 1, other: [] },
      { kind: 'failed', puts: 0, lines: 1, other: [] },
      { kind: 'failed', puts: 0, lines: 1, other: [] },
      { kind: 'failed', puts: 1, lines: 1, other: [] },
    ]);
  });
});

describe('first start with no contact (S38 R15)', () => {
  it('no stored contact, an empty one or one that is no plain e-mail reads no league and no account, writes nothing and names the missing contact', async () => {
    for (const trade of [{}, { contact: '' }, { contact: 'me' }]) {
      const run = world({ league: '', trade });
      expect(await run.run()).toEqual({ kind: 'no-contact' });
      expect(run.calls).toEqual(['status', 'settings']);
      expect(run.lines).toEqual(['launcher: no contact stored, the trade module is off']);
    }
  });
});

describe('first account', () => {
  it('an absent ownAccounts and account Exile#1234 put ownAccounts with every other member unchanged, both missing put both in one PUT, a typed list calls no account, and null, 429 or unreachable log one own account not set line and still write the league', async () => {
    const account = world({ league: 'Dawn', trade: { contact: CONTACT, poe2League: 'Dawn' } });
    expect(await account.run()).toMatchObject({
      kind: 'written',
      league: null,
      account: 'Exile#1234',
    });
    expect(account.puts).toEqual([
      {
        section: 'trade',
        body: { contact: CONTACT, poe2League: 'Dawn', ownAccounts: ['Exile#1234'] },
      },
    ]);
    expect(account.calls).not.toContain('leagues');

    const both = world({ league: '', trade: { contact: CONTACT, ownAccounts: [] } });
    expect(await both.run()).toMatchObject({
      kind: 'written',
      league: 'Forbidden Rites',
      account: 'Exile#1234',
    });
    expect(both.puts).toEqual([
      {
        section: 'trade',
        body: { contact: CONTACT, ownAccounts: ['Exile#1234'], poe2League: 'Forbidden Rites' },
      },
    ]);

    const typed = world({ league: 'Dawn', trade: { contact: CONTACT, ownAccounts: ['Typed#1'] } });
    expect(await typed.run()).toEqual({ kind: 'kept' });
    expect(typed.calls).not.toContain('account');

    for (const failing of [
      answer(200, '{"ok":true,"account":null}'),
      answer(429, '{}'),
      UNREACHABLE,
    ]) {
      const run = world({ league: '', trade: { contact: CONTACT }, account: failing });
      expect(await run.run()).toMatchObject({
        kind: 'written',
        league: 'Forbidden Rites',
        account: null,
      });
      expect(run.puts).toEqual([
        { section: 'trade', body: { contact: CONTACT, poe2League: 'Forbidden Rites' } },
      ]);
      expect(
        run.lines.filter((line) => line.startsWith('launcher: own account not set: ')),
      ).toHaveLength(1);
    }
  });
});

// @layer module. S35 R2, R5, R8, A1: the PoE1 character window through the client: paths on the stash call's host, the
// families, home only, GGG's text verbatim, the record's stream kind; and the door's adapter over the client's errors.
import { describe, expect, it } from 'vitest';
import { callResultOf, poe1CharacterDepsOf } from '../agent/characters/poe1-calls.ts';
import type { TransportResponse } from '../bank/types.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createTradeClient } from './create.ts';
import { fakeClientDeps } from './games.testing.ts';
import { createFakeBank, createFakeTransport, createMemoryArchive } from './testing.ts';

const COOKIE = 'COOKIE-CANARY-0a1b2c';

const answer = (
  status: number,
  body: string,
  contentType = 'application/json',
): TransportResponse => ({
  status,
  headers: { 'content-type': contentType },
  body: new TextEncoder().encode(body),
});

const rigOf = (reply: TransportResponse) => {
  const sent: string[] = [];
  const asked: string[] = [];
  const bank = createFakeBank();
  const archive = createMemoryArchive();
  const transportOf = (id: string) =>
    createFakeTransport(
      async (request) => {
        sent.push(`${id} ${request.method} ${request.path}`);
        return Promise.resolve({ ok: true, value: reply });
      },
      { id, account: 'x#1234', exit: 'proxied' },
    );
  const client = createTradeClient(
    {
      ...fakeClientDeps({
        transport: transportOf('own'),
        bank,
        archive,
        clock: createFakeClock({ wallMs: 1_800_000_000_000 }),
      }),
      others: [transportOf('a-1')],
      choose: (request) => {
        asked.push(request.kind);
        return ['a-1'];
      },
    },
    { game: 'poe1' },
  );
  const { characterWindow } = client;
  if (characterWindow === undefined) {
    throw new Error('the PoE1 client always sets characterWindow');
  }
  const deps = poe1CharacterDepsOf(characterWindow);
  return { deps, sent, asked, bank, archive };
};

const SIGNAL = new AbortController().signal;
const ITEMS =
  '{"items":[],"character":{"name":"Character2","league":"Standard","class":"Witch","level":43}}';

describe('character window', () => {
  it("the list, items and passives go to the character window on the default identity with the account and name encoded, families character, stash-items, character at priority agent, GGG's text verbatim", async () => {
    const list = rigOf(answer(200, '[ {"name":"Character1"} ]'));
    const items = rigOf(answer(200, ITEMS));
    const passives = rigOf(answer(200, '{"hashes":[1,2]}'));

    const results = [
      await list.deps.list('Account1#0001', SIGNAL),
      await items.deps.items('Account1#0001', 'Character 2', SIGNAL),
      await passives.deps.passives('Account1#0001', 'Character2', SIGNAL),
    ];

    expect(results).toEqual([
      { ok: true, text: '[ {"name":"Character1"} ]' },
      { ok: true, text: ITEMS },
      { ok: true, text: '{"hashes":[1,2]}' },
    ]);
    expect([...list.sent, ...items.sent, ...passives.sent]).toEqual([
      'own GET /character-window/get-characters?accountName=Account1%230001&realm=pc',
      'own GET /character-window/get-items?accountName=Account1%230001&realm=pc&character=Character%202',
      'own GET /character-window/get-passive-skills?accountName=Account1%230001&realm=pc&character=Character2',
    ]);
    expect([list, items, passives].flatMap((r) => r.asked)).toEqual([]);
    expect(
      [list, items, passives].flatMap((r) =>
        r.bank.requests.map((q) => [q.identity, q.family, q.priority, q.origin]),
      ),
    ).toEqual([
      ['own', 'character', 'agent', 'agent-character'],
      ['own', 'stash-items', 'agent', 'agent-character'],
      ['own', 'character', 'agent', 'agent-character'],
    ]);
    expect(items.archive.records.map((r) => [r.game, r.kind])).toEqual([
      ['poe1', 'character-items'],
    ]);
  });

  it('a list that is no array and a half that is no object are shape failures; 404, 403, 418 keep their status, 401 and the login page are the session', async () => {
    const outcomes = [
      await rigOf(answer(200, '{}')).deps.list('A#1', SIGNAL),
      await rigOf(answer(200, '[]')).deps.items('A#1', 'C', SIGNAL),
      await rigOf(answer(404, '')).deps.items('A#1', 'C', SIGNAL),
      await rigOf(answer(403, '')).deps.list('A#1', SIGNAL),
      await rigOf(answer(418, `teapot ${COOKIE}`)).deps.items('A#1', 'C', SIGNAL),
      await rigOf(answer(401, '')).deps.items('A#1', 'C', SIGNAL),
      await rigOf(answer(200, '<html>login</html>', 'text/html')).deps.items('A#1', 'C', SIGNAL),
    ];

    expect(outcomes.map((o) => (o.ok ? 'ok' : o.failure.kind))).toEqual([
      'egress',
      'egress',
      'http',
      'http',
      'http',
      'session',
      'session',
    ]);
    expect(outcomes.map((o) => (!o.ok && 'status' in o.failure ? o.failure.status : null))).toEqual(
      [null, null, 404, 403, 418, 401, 200],
    );
  });

  it('client refusals map to the door: budget waits the bank, stopped is stopping, a bad account a 400, a transport not ready one-sender', () => {
    const refused = (reason: 'budget' | 'stopped' | 'invalid-input' | 'no-session') =>
      callResultOf({
        ok: false,
        error: {
          kind: 'refused',
          reason,
          retryAfterMs: reason === 'budget' ? 2500 : null,
          detail: 'accountName empty',
        },
      });
    expect([
      refused('budget'),
      refused('stopped'),
      refused('invalid-input'),
      refused('no-session'),
    ]).toEqual([
      {
        ok: false,
        failure: {
          kind: 'refused',
          failure: { kind: 'bank-refused', retryAfterMs: 2500, detail: 'gated' },
        },
      },
      { ok: false, failure: { kind: 'refused', failure: { kind: 'stopping' } } },
      {
        ok: false,
        failure: {
          kind: 'refused',
          failure: { kind: 'bad-request', text: 'bad agent character: accountName empty' },
        },
      },
      { ok: false, failure: { kind: 'refused', failure: { kind: 'no-session' } } },
    ]);
    expect(
      callResultOf({
        ok: false,
        error: {
          kind: 'transport',
          cause: 'one-sender',
          status: null,
          detail: 'transport-not-ready',
          retryAfterMs: 5000,
        },
      }),
    ).toEqual({ ok: false, failure: { kind: 'refused', failure: { kind: 'one-sender' } } });
  });
});

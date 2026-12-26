// @layer module (the fixtures read from disk). S35 R1, R4, R5, R8 through the doors' entries over the test rig: the
// strict query (AC1), the refusals and their scrub (AC8), PoB2's login before any grant (AC4), 401 and 403 (AC5).
import { AgentCharacterQuerySchema, AgentCharactersQuerySchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { readAgentQuery } from '../strict-query.ts';
import {
  COOKIE,
  NOW_SEC,
  SIGNAL,
  TOKEN,
  errorOf,
  fixture,
  fixtureError,
  member,
  rig,
  settingsXml,
  text,
  type RigOptions,
} from './characters.testing.ts';
import { POB2_RENEW_TEXT } from '../../session/pob2-renew.ts';
import { runAgentCharacter, runAgentCharacters } from './index.ts';

const POE1 = 'agent-character.json';
const POE2 = 'agent-character-poe2.json';

describe('strict', () => {
  it("account with poe2, no name, a 501-character name, a repeated name, maxAgeMinutes 1441 answer the fixture's 400", async () => {
    const r = rig({});
    const one = AgentCharacterQuerySchema;
    const reads = [
      readAgentQuery('?name=Character1&game=poe2&account=Account1%230001', one, 'characters'),
      readAgentQuery('?account=Account1%230001', one, 'characters'),
      readAgentQuery(`?name=${'x'.repeat(501)}`, one, 'characters'),
      readAgentQuery('?name=a&name=b', one, 'characters'),
      readAgentQuery('?maxAgeMinutes=1441', AgentCharactersQuerySchema, 'characters'),
      readAgentQuery('?league=Standard', AgentCharactersQuerySchema, 'characters'),
    ];
    const texts = await Promise.all(
      reads.map(async (read) =>
        read.ok
          ? errorOf(await runAgentCharacter(r.deps, { name: 'Character1', ...read.value }, SIGNAL))
              .error
          : read.failure.text,
      ),
    );

    expect(texts).toEqual([
      fixtureError(fixture(POE2), 'badRequest'),
      'bad agent character: name is required',
      'bad agent character: name must be at most 500 characters',
      'bad agent character: query member "name" is given twice',
      'bad agent character: maxAgeMinutes must be at most 1440',
      fixtureError(fixture(POE1), 'badRequest'),
    ]);
    expect(r.grants).toEqual([]);
    expect(r.rows).toEqual([]);

    const noAccount = { ...rig({}).deps, accountName: () => '' };
    expect(errorOf(await runAgentCharacters(noAccount, {}, SIGNAL))).toEqual({
      status: 400,
      error: 'bad agent character: account is required',
    });
  });
});

const http =
  (status: number, body = '{}') =>
  () => ({ ok: false as const, failure: { kind: 'http' as const, status, text: body } });

describe('refusals', () => {
  it('404 name, 404 account, 403 PoE1 profile, 418 and a closed store answer their texts, the 418 echo of both canaries scrubbed', async () => {
    // The PoE1 door holds the cookie, the PoE2 door the token and the cookie; each echo starts at byte 192 of the
    // body, across the 200-byte cut.
    const echo = `{"error":{"message":"${'p'.repeat(170)}${COOKIE} ${TOKEN}"}}`;
    const poe2 = { game: 'poe2', name: 'Character1' } as const;
    const outcomes = [
      await runAgentCharacter(rig({ poe1: { items: http(404) } }).deps, { name: 'X9' }, SIGNAL),
      await runAgentCharacters(rig({ poe1: { list: http(404) } }).deps, {}, SIGNAL),
      await runAgentCharacters(rig({ poe1: { list: http(403) } }).deps, {}, SIGNAL),
      await runAgentCharacter(
        rig({ poe1: { items: http(418, echo) } }).deps,
        { name: 'X' },
        SIGNAL,
      ),
      await runAgentCharacter(
        rig({ settings: settingsXml(NOW_SEC + 60), poe2: () => ({ status: 418, body: echo }) })
          .deps,
        poe2,
        SIGNAL,
      ),
      await runAgentCharacter(rig({ storeClosed: true }).deps, { name: 'X' }, SIGNAL),
      await runAgentCharacter(rig({ storeClosed: true }).deps, poe2, SIGNAL),
    ];
    const answers = outcomes.map(errorOf);

    expect(answers.map((a) => a.status)).toEqual([404, 404, 403, 400, 400, 503, 503]);
    expect(answers[0]?.error).toBe(fixtureError(fixture(POE1), 'notFound'));
    expect(answers[1]?.error).toBe(fixtureError(fixture(POE1), 'accountNotFound'));
    expect(answers[2]?.error).toBe(fixtureError(fixture(POE1), 'profilePrivate'));
    expect(answers[3]?.error).toMatch(/^egress: stash-items answered 418: \{"error":/u);
    expect(answers[4]?.error).toMatch(/^egress: GGG's PoE2 character API answered 418: /u);
    expect(answers[5]?.error).toBe(fixtureError(fixture(POE1), 'archiveUnreachable'));
    expect(answers[6]?.error).toBe(fixtureError(fixture(POE2), 'archiveUnreachable'));
    for (const canary of [TOKEN, COOKIE, TOKEN.slice(0, 8), COOKIE.slice(0, 8)]) {
      expect(JSON.stringify(answers)).not.toContain(canary);
    }
  });

  // The PoE1 halves come through the trade client, whose transport answers scrubbed bytes (send-secrets.test.ts).
  it('a PoE2 200 answer echoing the token or the cookie is kept in the row and the answer with each echo replaced', async () => {
    const echo = `{"characters":[{"name":"${TOKEN} ${COOKIE}"}]}`;
    const poe2 = rig({
      settings: settingsXml(NOW_SEC + 60),
      poe2: () => ({ status: 200, body: echo }),
    });
    const answer = await runAgentCharacters(poe2.deps, { game: 'poe2' }, SIGNAL);

    expect(poe2.rows.map((row) => row.list)).toEqual([
      '{"characters":[{"name":"<redacted> <redacted>"}]}',
    ]);
    for (const canary of [TOKEN, COOKIE]) {
      expect(JSON.stringify([answer, poe2.rows])).not.toContain(canary);
    }
  });

  it("null path, absent file, abc and past expiry answer R4's and S46's texts with no grant; 401 the expired text and 403 the refused text, one row each and no retry", async () => {
    const login = async (o: RigOptions) => {
      const r = rig(o);
      const out = errorOf(
        await runAgentCharacter(r.deps, { game: 'poe2', name: 'Character1' }, SIGNAL),
      );
      return { ...out, grants: r.grants.length, sent: r.sent.length, rows: r.rows, lines: r.lines };
    };
    const noPath = await login({ settings: null });
    const absent = await login({});
    const abc = await login({ settings: settingsXml('abc') });
    const past = await login({ settings: settingsXml(NOW_SEC - 1) });
    const s401 = await login({
      settings: settingsXml(NOW_SEC + 60),
      poe2: () => ({ status: 401, body: TOKEN }),
    });
    const s403 = await login({
      settings: settingsXml(NOW_SEC + 60),
      poe2: () => ({ status: 403, body: `<html>${TOKEN}</html>` }),
    });

    const poe2 = fixture(POE2);
    expect(
      [noPath, absent, abc, past].map((a) => [a.status, a.error, a.grants, a.rows.length]),
    ).toEqual([
      [503, "PoB2's settings path is not set: set agent.pob2Settings to PoB2's Settings.xml", 0, 1],
      [503, fixtureError(poe2, 'loginMissing'), 0, 1],
      // S46 R2: an expired pass with a refresh token is renewed first; the rig's token host answers 500.
      [503, POB2_RENEW_TEXT.failed, 0, 1],
      [503, POB2_RENEW_TEXT.failed, 0, 1],
    ]);
    expect([s401, s403].map((a) => [a.status, a.error, a.sent, a.rows.length])).toEqual([
      [503, fixtureError(poe2, 'loginExpired'), 1, 1],
      [503, fixtureError(poe2, 'loginRefused'), 1, 1],
    ]);
    expect(s403.rows[0]?.refusal).toBe(fixtureError(poe2, 'loginRefused'));
    expect(JSON.stringify([s401, s403])).not.toContain(TOKEN);
  });

  it('a 404 on get-passive-skills after a good get-items answers 503 naming the half, and the next call fetches only the missing half', async () => {
    let passives404 = true;
    const passives = text(member(member(fixture(POE1), 'upstream'), 'passives'));
    const r = rig({
      poe1: {
        passives: () =>
          passives404 ? http(404, '{"error":{"code":1}}')() : { ok: true, text: passives },
      },
    });
    const partial = errorOf(await runAgentCharacter(r.deps, { name: 'Character2' }, SIGNAL));
    passives404 = false;
    const next = await runAgentCharacter(r.deps, { name: 'Character2' }, SIGNAL);

    expect(partial).toEqual({
      status: 503,
      error: 'egress: character answered 404: {"error":{"code":1}}',
    });
    expect(r.poe1Calls).toEqual(['items', 'passives', 'passives']);
    expect(next.ok && next.answer.cached).toBe(false);
    expect(r.rows[0]?.items).not.toBeNull();
  });
});

// @layer module (the fixtures read from disk). S35 R6 (AC6), R2 (AC2), R7, R9 (AC9), R10 (AC10) through the doors'
// entries over the test rig.
import {
  AgentCharacterAnswerSchema,
  AgentCharacterPoe2AnswerSchema,
  AgentCharactersAnswerSchema,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import {
  ACCOUNT,
  NOW_SEC,
  SIGNAL,
  errorOf,
  fixture,
  member,
  rig,
  settingsXml,
} from './characters.testing.ts';
import { runAgentCharacter, runAgentCharacters } from './index.ts';

const withoutComment = (o: unknown): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => k !== 'comment'));

const GRANT = {
  identity: 'own',
  family: 'character-poe2',
  priority: 'agent',
  origin: 'agent-character-poe2',
} as const;

describe('answers', () => {
  it('the PoE2 list and character equal the scrubbed fixture, from GGG once, then replayed at no call with cached and ageMinutes', async () => {
    const poe2 = fixture('agent-character-poe2.json');
    const r = rig({ settings: settingsXml(NOW_SEC + 3600) });
    const list = await runAgentCharacters(r.deps, { game: 'poe2' }, SIGNAL);
    const one = await runAgentCharacter(r.deps, { game: 'poe2', name: 'Character1' }, SIGNAL);
    r.advance(3 * 60_000);
    const again = await runAgentCharacter(r.deps, { game: 'poe2', name: 'Character1' }, SIGNAL);

    expect(list).toEqual({ ok: true, answer: member(poe2, 'listResponse') });
    // The fixture writes `body` as a pointer to the upstream character it relays verbatim.
    const response = {
      ...withoutComment(member(poe2, 'response')),
      body: member(member(poe2, 'upstream'), 'character'),
    };
    expect(AgentCharacterPoe2AnswerSchema.parse(response)).toEqual(response);
    expect(one).toEqual({ ok: true, answer: response });
    expect(again).toEqual({ ok: true, answer: { ...response, cached: true, ageMinutes: 3 } });
    expect(r.sent).toEqual(['/character/poe2', '/character/poe2/Character1']);
    expect(r.grants).toEqual([GRANT, GRANT]);
    expect(r.deps.allowance.callsThisHour()).toBe(2);
    const shape = r.rows.map((row) => [
      row.name,
      row.list !== null,
      row.body !== null,
      row.replayOf,
    ]);
    expect(shape).toEqual([
      [null, true, false, null],
      ['Character1', false, true, null],
      ['Character1', false, false, 2],
    ]);
    expect(r.lines.map((l) => [l.stream, l.game, l.line.status])).toEqual([
      ['agent/characters', 'poe2', 200],
      ['agent/characters', 'poe2', 200],
      ['agent/characters', 'poe2', 200],
    ]);
  });

  it('the PoE1 list and character equal the scrubbed fixture; twice inside 5 minutes and once with maxAgeMinutes 0 GGG sees both halves once, then again', async () => {
    const poe1 = fixture('agent-character.json');
    const r = rig({});
    const list = await runAgentCharacters(r.deps, { account: ACCOUNT }, SIGNAL);
    const one = await runAgentCharacter(r.deps, { account: ACCOUNT, name: 'Character2' }, SIGNAL);
    r.advance(3 * 60_000);
    const cached = await runAgentCharacter(r.deps, { name: 'Character2' }, SIGNAL);
    const fresh = await runAgentCharacter(r.deps, { name: 'Character2', maxAgeMinutes: 0 }, SIGNAL);

    expect(AgentCharactersAnswerSchema.safeParse(member(poe1, 'listResponse')).success).toBe(true);
    expect(list).toEqual({ ok: true, answer: member(poe1, 'listResponse') });
    expect(AgentCharacterAnswerSchema.safeParse(member(poe1, 'response')).success).toBe(true);
    expect(one).toEqual({ ok: true, answer: member(poe1, 'response') });
    expect(cached).toEqual({ ok: true, answer: withoutComment(member(poe1, 'cachedResponse')) });
    expect(fresh.ok && fresh.answer.cached).toBe(false);
    expect(r.poe1Calls).toEqual(['list', 'items', 'passives', 'items', 'passives']);
    expect(r.deps.allowance.callsThisHour()).toBe(5);
    const shape = r.rows.map((row) => [row.items !== null, row.passives !== null, row.replayOf]);
    expect(shape).toEqual([
      [false, false, null],
      [true, true, null],
      [false, false, 2],
      [true, true, null],
    ]);
  });
});

describe('agent_characters rows', () => {
  it("a fresh call, a full replay and a refusal write three rows, GGG's bytes only in the first", async () => {
    const r = rig({});
    await runAgentCharacter(r.deps, { name: 'Character2' }, SIGNAL);
    await runAgentCharacter(r.deps, { name: 'Character2' }, SIGNAL);
    for (let i = 0; i < 20; i += 1) {
      r.deps.allowance.count();
    }
    const capped = errorOf(await runAgentCharacter(r.deps, { name: 'Character3' }, SIGNAL));

    expect(capped).toEqual({ status: 429, error: 'agent cap' });
    const shape = r.rows.map((row) => [
      row.status,
      row.items !== null || row.passives !== null,
      row.replayOf,
      row.refusal,
    ]);
    expect(shape).toEqual([
      [200, true, null, null],
      [200, false, 1, null],
      [429, false, null, 'agent cap'],
    ]);
  });
});

describe('deadline', () => {
  it('a grant held past 85000 ms answers the deadline row', async () => {
    const r = rig({ settings: settingsXml(NOW_SEC + 3600), grant: 'hold' });
    const pending = runAgentCharacter(r.deps, { game: 'poe2', name: 'Character1' }, SIGNAL);
    // The login read and the grant ask are a few awaits deep; let them reach the held grant.
    await flush(50);
    expect(r.grants).toHaveLength(1);
    r.advance(85_000);

    expect(errorOf(await pending)).toEqual({
      status: 503,
      error: 'deadline: /v1/agent/character held past 85 s',
    });
    expect(r.sent).toEqual([]);
  });
});

describe('a grant that arrives after the caller left (review suspicion)', () => {
  it('sends nothing and counts no call against the hourly 20', async () => {
    const r = rig({ settings: settingsXml(NOW_SEC + 3600), grant: 'late' });
    const pending = runAgentCharacter(r.deps, { game: 'poe2', name: 'Character1' }, SIGNAL);
    await flush(50);
    r.advance(85_000);

    expect(errorOf(await pending).status).toBe(503);
    expect(r.sent).toEqual([]);
    expect(r.deps.allowance.callsThisHour()).toBe(0);
  });
});

describe('a name the OAuth path refuses (review W7)', () => {
  it('a/b, a\\b and a/../b answer 400 before the login read, the grant and the allowance turn', async () => {
    const r = rig({ settings: settingsXml(NOW_SEC + 3600) });
    const answers = [];
    for (const name of ['a/b', 'a\\b', 'a/../b']) {
      answers.push(errorOf(await runAgentCharacter(r.deps, { game: 'poe2', name }, SIGNAL)));
    }

    expect(answers).toEqual(
      Array.from({ length: 3 }, () => ({
        status: 400,
        error: 'bad agent character: name is not a character name',
      })),
    );
    expect([r.grants, r.sent, r.reads, r.deps.allowance.callsThisHour()]).toEqual([[], [], [], 0]);
  });
});

describe('the character queue (review W5)', () => {
  it('with one request in flight and 4 waiting, a sixth answers 429 agent cap at once; a waiting run whose caller left reads nothing', async () => {
    const r = rig({ settings: settingsXml(NOW_SEC + 3600), grant: 'hold' });
    const one = { game: 'poe2', name: 'Character1' } as const;
    const pending = Array.from({ length: 5 }, async () => runAgentCharacter(r.deps, one, SIGNAL));
    await flush(50);

    const sixth = await runAgentCharacter(r.deps, one, SIGNAL);
    expect(errorOf(sixth)).toEqual({ status: 429, error: 'agent cap' });

    const readsInFlight = r.reads.length;
    r.advance(85_000);
    const answers = await Promise.all(pending);
    // The queued closures start after the answers: let each reach its first read.
    await flush(200);
    expect(answers.map((a) => errorOf(a).status)).toEqual([503, 503, 503, 503, 503]);
    // Only the request in flight asked the bank: the four that waited past their deadline never ran.
    expect(r.grants).toHaveLength(1);
    expect(r.reads).toHaveLength(readsInFlight);
  });
});

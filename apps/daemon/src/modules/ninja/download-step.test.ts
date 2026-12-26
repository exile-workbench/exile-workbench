// @layer unit. S8 Task 15 (R3, R10, R28): one poe.ninja download through the bank, the transport and the archive, on a fake clock.
// S17 R1, R6, R14 (AC1, AC6, AC15): the 23 types, a unique answer archived before it joins, type drift once per type per pass.
import { createHash } from 'node:crypto';
import {
  LeagueIdSchema,
  NINJA_EXCHANGE_TYPES,
  NINJA_TYPES,
  NINJA_UNIQUE_TYPES,
  NinjaPriceTableSchema,
  type NinjaPriceTable,
  type NinjaType,
} from '@exile-workbench/contracts';
import { newPass, recordAnswer } from '@exile-workbench/pricing';
import { NINJA_MAX_BODY_BYTES, NINJA_TIMEOUT_MS, type RefusalReason } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import { MONO_MS, WALL_MS, currencyBody, failure, harness, ok } from './download-step.testkit.ts';
import { decideTick } from './due.ts';

const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');
const HOUR_MS = 3_600_000;
const CURRENCY_BODY = currencyBody();

const signal = new AbortController().signal;
const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

const REFUSALS: readonly RefusalReason[] = [
  'background-off',
  'gated',
  'background-wait',
  'wait-bound',
  'evicted',
  'snapshot-unread',
] as const;

const TABLE = NinjaPriceTableSchema.parse({
  v: 1,
  divineChaos: 10,
  exaltedPerDivine: 500,
  exaltedChaos: 0.02,
  byTradeId: { chaos: 1, divine: 10, exalted: 0.02 },
  lines: {},
  readTypes: [...NINJA_EXCHANGE_TYPES],
  currencySha256: 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1',
});

const priorityOf = (newestAgeMs: number | null): 'click' | 'background' => {
  const decision = decideTick(
    {
      league: LEAGUE,
      enabled: true,
      newestRow:
        newestAgeMs === null
          ? null
          : { firstDownloadMs: WALL_MS - newestAgeMs, table: TABLE, askedAll: true },
      underWay: null,
      lastReadMonoMs: MONO_MS,
      gameRunning: null,
    },
    { monoMs: MONO_MS, wallMs: WALL_MS },
  );
  if (decision.priority === undefined) {
    throw new Error(`no download decided: ${decision.why}`);
  }
  return decision.priority;
};

describe('download step', () => {
  it('a background pass for Forbidden Rites requests the 23 types in NINJA_TYPES order, the 8 unique types on the stash item overview path, and no dense path', async () => {
    const h = harness();
    let pass = newPass();
    for (let i = 0; i < NINJA_TYPES.length; i += 1) {
      const result = await h.step.run({ league: LEAGUE, priority: 'background', pass }, signal);
      expect(result.outcome).toBe('changed');
      ({ pass } = result);
    }
    const done = await h.step.run({ league: LEAGUE, priority: 'background', pass }, signal);

    expect(done.outcome).toBe('unchanged');
    expect(h.sends.map((r) => `${r.method} ${r.path}`)).toStrictEqual([
      ...NINJA_EXCHANGE_TYPES.map(
        (t) => `GET /poe2/api/economy/exchange/current/overview?league=Forbidden+Rites&type=${t}`,
      ),
      ...NINJA_UNIQUE_TYPES.map(
        (t) => `GET /poe2/api/economy/stash/current/item/overview?league=Forbidden+Rites&type=${t}`,
      ),
    ]);
    expect(h.sends[0]?.path).toContain('type=Currency');
    expect(h.sends.some((r) => r.path.includes('/dense/'))).toBe(false);
    expect(h.archived).toHaveLength(23);
    expect(h.archived.every((a) => a.stream === 'ninja')).toBe(true);
    expect(h.acquires.every((a) => a.priority === 'background')).toBe(true);
  });
  it('click without a servable pass and background with an old one, each of the 7 refusals sends nothing and yields, retryAfterMs 120000 blocks acquire for 120000 ms, observe runs once with family ninja, spender own and the status (null on timeout) before the check', async () => {
    // R3: the priority the job asks at comes from what is due.
    for (const [ageMs, expected] of [
      [null, 'click'],
      [HOUR_MS + 1, 'background'],
    ] as const) {
      const h = harness();
      const priority = priorityOf(ageMs);
      await h.step.run({ league: LEAGUE, priority, pass: newPass() }, signal);
      expect(h.acquires).toStrictEqual([
        { identity: 'own', family: 'ninja', priority: expected, origin: 'ninja' },
      ]);
    }

    // Each refusal: nothing sent, observed or archived, the tick yielded, the pass unchanged.
    for (const reason of REFUSALS) {
      const h = harness({ grant: () => ({ kind: 'refused', reason, retryAfterMs: 5000 }) });
      const pass = newPass();
      const result = await h.step.run({ league: LEAGUE, priority: 'click', pass }, signal);
      expect({ reason, outcome: result.outcome, events: h.events }).toStrictEqual({
        reason,
        outcome: 'yielded',
        events: ['acquire'],
      });
      expect(result.pass).toStrictEqual(pass);
    }

    // retryAfterMs on the monotonic clock: no acquire before 120000 ms, one at 120000 ms.
    let refuse = true;
    const blocked = harness({
      grant: () =>
        refuse ? { kind: 'refused', reason: 'gated', retryAfterMs: 120000 } : { kind: 'granted' },
    });
    const run = async (): Promise<string> =>
      (await blocked.step.run({ league: LEAGUE, priority: 'click', pass: newPass() }, signal))
        .outcome;
    expect(await run()).toBe('yielded');
    refuse = false;
    blocked.advance(119999);
    expect(await run()).toBe('yielded');
    expect(blocked.acquires).toHaveLength(1);
    blocked.advance(1);
    expect(await run()).toBe('changed');
    expect(blocked.acquires).toHaveLength(2);

    // Spec Q12: no ninja transport built is an absent peer: no acquire, nothing sent, yielded.
    const none = harness({ transport: 'none' });
    const noTransport = await none.step.run(
      { league: LEAGUE, priority: 'click', pass: newPass() },
      signal,
    );
    expect(noTransport.outcome).toBe('yielded');
    expect(none.events).toStrictEqual([]);

    // An answer is observed once with its status, before the archive line and the check.
    const answered = harness({ answer: () => ok('not found', 404) });
    const failed = await answered.step.run(
      { league: LEAGUE, priority: 'click', pass: newPass() },
      signal,
    );
    expect(failed.outcome).toBe('failed');
    expect(answered.events).toStrictEqual(['acquire', 'send', 'observe', 'archive']);
    expect(answered.observes).toStrictEqual([
      {
        identity: 'own',
        family: 'ninja',
        spender: 'own',
        origin: 'ninja',
        priority: 'click',
        status: 404,
        headers: { 'content-type': 'application/json', 'set-cookie': 'x=1' },
      },
    ]);

    // A timeout (the transport's NINJA_TIMEOUT_MS deadline) is observed once with status null and no headers, nothing archived.
    const timedOut = harness({ answer: () => failure('timeout') });
    const late = await timedOut.step.run(
      { league: LEAGUE, priority: 'click', pass: newPass() },
      signal,
    );
    expect(late.outcome).toBe('failed');
    expect(timedOut.events).toStrictEqual(['acquire', 'send', 'observe']);
    expect(timedOut.observes).toStrictEqual([
      {
        identity: 'own',
        family: 'ninja',
        spender: 'own',
        origin: 'ninja',
        priority: 'click',
        status: null,
        headers: {},
      },
    ]);
  });

  it('an invalid Currency answer is archived and never joins while 8388609 bytes and 30001 ms archive nothing', async () => {
    // A Currency body with this core and these lines.
    const currency = (core: object, lines: object[]): string =>
      JSON.stringify({ core, lines, items: [] });
    const LINE = [{ id: 'a' }];
    const invalid = [
      [
        'primary chaos',
        200,
        currency({ primary: 'chaos', rates: { chaos: 1, exalted: 70 } }, LINE),
      ],
      ['no lines', 200, currency({ primary: 'divine', rates: { chaos: 10, exalted: 700 } }, [])],
      ['no exalted', 200, currency({ primary: 'divine', rates: { chaos: 10 } }, LINE)],
      ['chaos 0', 200, currency({ primary: 'divine', rates: { chaos: 0, exalted: 700 } }, LINE)],
      ['404', 404, '<html>not found</html>'],
    ] as const;
    for (const [name, status, body] of invalid) {
      const c = { name, status, body };
      const h = harness({ answer: () => ok(c.body, c.status) });
      const pass = newPass();
      const result = await h.step.run({ league: LEAGUE, priority: 'click', pass }, signal);
      expect({ name: c.name, outcome: result.outcome, joined: result.joined }).toStrictEqual({
        name: c.name,
        outcome: 'failed',
        joined: null,
      });
      expect(result.pass.answered).toStrictEqual(pass.answered);
      expect(result.bodySha256).toBe(sha256(c.body));
      expect(h.archived).toHaveLength(1);
      expect(h.archived[0]?.stream).toBe('ninja');
      expect(h.archived[0]?.answer).toMatchObject({
        v: 1,
        game: 'poe2',
        origin: 'ninja',
        method: 'GET',
        url: '/poe2/api/economy/exchange/current/overview?league=Forbidden+Rites&type=Currency',
        status: c.status,
        responseHeaders: { 'content-type': 'application/json' },
        body: c.body,
        bodyBase64: null,
        bodyBytes: new TextEncoder().encode(c.body).byteLength,
      });
    }

    // Positive control: a valid Currency at 29999 ms joins, its line archived, its sha256 returned.
    const inTime = harness({
      answer: (_req, h) => {
        h.advance(29999);
        return ok(CURRENCY_BODY);
      },
    });
    const joined = await inTime.step.run(
      { league: LEAGUE, priority: 'click', pass: newPass() },
      signal,
    );
    expect(joined.outcome).toBe('changed');
    expect(joined.bodySha256).toBe(sha256(CURRENCY_BODY));
    expect(joined.joined).toMatchObject({
      type: 'Currency',
      body: CURRENCY_BODY,
      bodySha256: sha256(CURRENCY_BODY),
    });
    expect(joined.pass).toStrictEqual(
      recordAnswer(newPass(), {
        type: 'Currency',
        monoMs: MONO_MS + 29999,
        bodySha256: sha256(CURRENCY_BODY),
      }),
    );
    expect(inTime.archived).toHaveLength(1);

    // The poe.ninja transport owns the 30000 ms deadline and the byte cap: past either it answers a failure.
    const tooLate = harness({ answer: () => failure('timeout') });
    const overCap = harness({ answer: () => failure('too-large') });
    for (const [name, h] of [
      [`past ${String(NINJA_TIMEOUT_MS)} ms`, tooLate],
      [`over ${String(NINJA_MAX_BODY_BYTES)} bytes`, overCap],
    ] as const) {
      const pass = newPass();
      const result = await h.step.run({ league: LEAGUE, priority: 'click', pass }, signal);
      expect({
        name,
        outcome: result.outcome,
        joined: result.joined,
        sha: result.bodySha256,
      }).toStrictEqual({
        name,
        outcome: 'failed',
        joined: null,
        sha: null,
      });
      expect(result.pass.answered).toStrictEqual(pass.answered);
      expect({ name, archived: h.archived.length }).toStrictEqual({ name, archived: 0 });
    }
  });

  it('a valid answer whose archive append fails is failed and never joins (R10)', async () => {
    const h = harness({
      archive: () => ({ ok: false, error: { kind: 'archive', cause: 'io', detail: 'disk' } }),
    });
    const pass = newPass();
    const result = await h.step.run({ league: LEAGUE, priority: 'click', pass }, signal);

    expect([result.outcome, result.joined, result.bodySha256]).toStrictEqual([
      'failed',
      null,
      null,
    ]);
    expect(result.pass.answered).toStrictEqual(pass.answered);
    expect(h.archived).toHaveLength(1);
  });
});

/** A pass with every type before `type` in NINJA_TYPES answered. */
const passBefore = (type: NinjaType) =>
  NINJA_TYPES.slice(0, NINJA_TYPES.indexOf(type)).reduce(
    (p, t) => recordAnswer(p, { type: t, monoMs: MONO_MS, bodySha256: 'a'.repeat(64) }),
    newPass(),
  );

const FLASKS_BODY = JSON.stringify({
  core: { primary: 'divine', rates: { chaos: 10.67, exalted: 761.1 } },
  lines: [{ id: 375, name: "Olroth's Resolve", baseType: 'Ultimate Life Flask', primaryValue: 5 }],
});

const runesLine = { type: 'Runes', divines: 0.01, chaos: 0.1067, thin: false } as const;

/** The memo row's table, holding `runes` Runes lines. */
const memoWith = (runes: number): NinjaPriceTable =>
  NinjaPriceTableSchema.parse({
    ...TABLE,
    lines: Object.fromEntries(
      Array.from({ length: runes }, (_, i) => [`Rune ${String(i)}`, runesLine]),
    ),
  });

describe('download step', () => {
  it('a unique answer is appended to the ninja stream before it joins', async () => {
    const h = harness({ answer: () => ok(FLASKS_BODY) });
    const result = await h.step.run(
      { league: LEAGUE, priority: 'background', pass: passBefore('UniqueFlasks') },
      signal,
    );

    expect(h.events).toStrictEqual(['acquire', 'send', 'observe', 'archive']);
    expect(h.archived.map((a) => [a.stream, a.answer.body])).toStrictEqual([
      ['ninja', FLASKS_BODY],
    ]);
    expect(result.joined).toMatchObject({
      type: 'UniqueFlasks',
      body: FLASKS_BODY,
      ref: { file: 'ninja/x.jsonl', offset: 1, length: 1 },
    });
    expect(result.joined?.overview.lines).toHaveLength(1);

    const unarchived = harness({
      answer: () => ok(FLASKS_BODY),
      archive: () => ({ ok: false, error: { kind: 'archive', cause: 'io', detail: 'disk' } }),
    });
    const lost = await unarchived.step.run(
      { league: LEAGUE, priority: 'background', pass: passBefore('UniqueFlasks') },
      signal,
    );
    expect([lost.outcome, lost.joined]).toStrictEqual(['failed', null]);
  });

  it('Runes answering lines [] over a memo row with 3 Runes lines logs one ninja.type-drift line, a second in the pass none, and none over a row with no Runes line', async () => {
    const pass = passBefore('Runes');
    const drift = harness({ newestTable: memoWith(3) });
    const first = await drift.step.run({ league: LEAGUE, priority: 'background', pass }, signal);
    expect(first.outcome).toBe('changed');
    expect(first.drifted).toStrictEqual(['Runes']);
    const again = await drift.step.run(
      { league: LEAGUE, priority: 'background', pass, drifted: first.drifted },
      signal,
    );
    expect(again.outcome).toBe('changed');
    expect(drift.logs.filter((l) => l['event'] === 'ninja.type-drift')).toStrictEqual([
      { event: 'ninja.type-drift', league: LEAGUE, type: 'Runes', lastLines: 3 },
    ]);
    // The marks are the pass's: a new pass logs the drift again.
    await drift.step.run({ league: LEAGUE, priority: 'background', pass }, signal);
    expect(drift.logs.filter((l) => l['event'] === 'ninja.type-drift')).toHaveLength(2);

    for (const table of [memoWith(0), null]) {
      const quiet = harness({ newestTable: table });
      const result = await quiet.step.run({ league: LEAGUE, priority: 'background', pass }, signal);
      expect(result.outcome).toBe('changed');
      expect(quiet.logs.filter((l) => l['event'] === 'ninja.type-drift')).toStrictEqual([]);
    }
  });
});

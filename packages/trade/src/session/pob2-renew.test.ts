// @layer unit. S46 R2-R6, AC1-AC6: PoB2's pass renewed through a fake token host and an in-memory Settings.xml, never the
// machine's file or GGG; a failure before GGG's 200 writes nothing, after it the new pass is never lost, and no token
// reaches an answer, a row or a line.
import { describe, expect, it, vi } from 'vitest';
import { runAgentCharacter } from '../agent/characters/index.ts';
import {
  NOW_SEC,
  SETTINGS,
  SIGNAL,
  errorOf,
  rig,
  type RenewalReply,
  type RigOptions,
} from '../agent/characters/characters.testing.ts';
import { POB2_RENEW_TEXT, type Pob2RenewAsk } from './pob2-renew.ts';

const OLD_ACCESS = 'ACCESS-OLD-CANARY-5d1c';
const OLD_REFRESH = 'REFRESH-OLD-CANARY-77a0';
const NEW_ACCESS = 'ACCESS-NEW-CANARY-e3f9';
const NEW_REFRESH = 'REFRESH-NEW-CANARY-19bb';
const TOKENS = [OLD_ACCESS, OLD_REFRESH, NEW_ACCESS, NEW_REFRESH] as const;

/** A file as PoB2 may hold it: a BOM, CRLF, a comment, odd spacing, single quotes and other attributes around the three. */
const xmlOf = (access: string, refresh: string, expiry: string): string =>
  `\uFEFF<?xml version="1.0" encoding="UTF-8"?>\r\n<!-- lastToken="not this one" -->\r\n<PathOfBuilding2>\r\n` +
  `\t<Mode mode="LIST"/>\r\n\t<Accounts lastAccountName="Акаунт#0001"  lastToken = '${access}'\r\n` +
  `\t\tlastRealm="PC" lastRefreshToken="${refresh}"\ttokenExpiry="${expiry}" />\r\n</PathOfBuilding2>\r\n`;

const EXPIRED = xmlOf(OLD_ACCESS, OLD_REFRESH, String(NOW_SEC - 1));
const RENEWED = xmlOf(NEW_ACCESS, NEW_REFRESH, String(NOW_SEC + 36_000));
const OTHERS = xmlOf('ACCESS-OTHER-0000', 'REFRESH-OTHER-0000', '1');

const ASK = {
  settingsPath: SETTINGS,
  refreshToken: OLD_REFRESH,
  version: '0.26.0',
  nowSec: NOW_SEC,
} as const satisfies Pob2RenewAsk;

const GOOD = {
  status: 200,
  body: JSON.stringify({
    access_token: NEW_ACCESS,
    refresh_token: NEW_REFRESH,
    expires_in: 36_000,
  }),
} as const satisfies RenewalReply;

const RENEWED_OK = { ok: true, value: { token: NEW_ACCESS, expiresAt: NOW_SEC + 36_000 } } as const;
const FAILED = { ok: false, error: POB2_RENEW_TEXT.failed } as const;
const COPY_OLD = `${SETTINGS}=${EXPIRED}`;
const COPY_NEW = `${SETTINGS}=${RENEWED}`;

/** The rig over an expired Settings.xml and GGG's 200, its one renewer called straight. */
const world = (o: RigOptions = {}) => {
  const r = rig({ settings: EXPIRED, renewal: () => GOOD, ...o });
  return { r, renew: async () => await r.deps.poe2.renew(ASK) };
};

// maxAgeMinutes 0: every load reads the login, none is answered from the archive.
const load = async (r: ReturnType<typeof rig>) =>
  await runAgentCharacter(r.deps, { game: 'poe2', name: 'Character1', maxAgeMinutes: 0 }, SIGNAL);

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
};

describe("the renewal of PoB2's pass", () => {
  it('renews once, writes the three values after a copy and the load goes on', async () => {
    const { r } = world();

    const one = await load(r);

    const temp = r.mem.temps[0] ?? '';
    expect(one.ok).toBe(true);
    expect(r.sent).toEqual(['/oauth/token', '/character/poe2/Character1']);
    expect(r.tokens).toEqual([OLD_REFRESH, NEW_ACCESS]);
    expect(r.mem.text(SETTINGS)).toBe(RENEWED);
    expect(r.copies).toEqual([COPY_OLD]);
    expect(r.mem.log).toEqual([
      'copy',
      `write ${temp}`,
      'request',
      `write ${temp}`,
      `rename ${SETTINGS}`,
    ]);
    expect(r.mem.paths()).toEqual([SETTINGS]);
  });

  it('sends one renewal for two calls at once', async () => {
    const w = world();

    const answers = await Promise.all([w.renew(), w.renew()]);

    expect(w.r.signals).toHaveLength(1);
    expect(answers).toEqual([RENEWED_OK, RENEWED_OK]);
    expect(w.r.mem.text(SETTINGS)).toBe(RENEWED);
  });

  it('renews nothing while PoB2 runs', async () => {
    const w = world({ running: true });

    expect(await w.renew()).toEqual({ ok: false, error: POB2_RENEW_TEXT.open });
    expect(POB2_RENEW_TEXT.open).toBe(
      'PoB2 is open: press Import in it once, it renews the pass itself',
    );
    expect([w.r.signals, w.r.copies, w.r.mem.log]).toEqual([[], [], []]);
    expect(w.r.mem.text(SETTINGS)).toBe(EXPIRED);
  });

  it('writes nothing when GGG refuses', async () => {
    for (const status of [400, 401]) {
      const w = world({
        renewal: () => ({ status, body: `{"error":"invalid_grant","x":"${OLD_REFRESH}"}` }),
      });

      const answers = [await w.renew(), await w.renew()];

      expect(answers).toEqual([
        { ok: false, error: POB2_RENEW_TEXT.ended },
        { ok: false, error: POB2_RENEW_TEXT.ended },
      ]);
      expect(w.r.signals).toHaveLength(1);
      expect(w.r.mem.log).toEqual(['copy', `write ${w.r.mem.temps[0] ?? ''}`, 'request']);
      expect([w.r.mem.text(SETTINGS), w.r.mem.paths()]).toEqual([EXPIRED, [SETTINGS]]);
    }
    expect(POB2_RENEW_TEXT.ended).toBe(
      "PoB2's GGG login ended: open Path of Building 2, Import tab, log in once",
    );
  });

  // Review C1 supersedes the spec's AC5 restore: after GGG's 200 the old pass is dead, so text someone else wrote stays.
  it('keeps the new pass in a copy and writes over nobody when the read-back differs', async () => {
    const after = world({ mem: { afterRename: () => OTHERS } });
    const before = world({ mem: { beforeRename: () => OTHERS } });

    expect([await after.renew(), await before.renew()]).toEqual([RENEWED_OK, RENEWED_OK]);
    for (const w of [after, before]) {
      expect(w.r.mem.text(SETTINGS)).toBe(OTHERS);
      expect(w.r.copies).toEqual([COPY_OLD, COPY_NEW]);
    }
    expect(before.r.mem.log.some((l) => l.startsWith('rename'))).toBe(false);
  });

  it('never shows a token', async () => {
    const replies: RenewalReply[] = [
      { status: 400, body: OLD_REFRESH },
      { status: 500, body: `oops ${OLD_REFRESH} ${NEW_ACCESS}` },
      { status: 200, body: `{"access_token":"${NEW_ACCESS}"}` },
      { fail: 'network' },
    ];
    const answers: unknown[] = [];
    for (const reply of replies) {
      answers.push(await world({ renewal: () => reply }).renew());
    }
    answers.push(
      await world({ running: true }).renew(),
      await world({ running: [false, true] }).renew(),
    );
    const ok = world();
    const loaded = await load(ok.r);
    const kept = world({ mem: { renameFails: Infinity } });
    const unsaved = [await load(kept.r), await load(kept.r)];
    const refused = world({ renewal: () => ({ status: 401, body: OLD_REFRESH }) });
    const ended = await load(refused.r);

    expect(errorOf(ended)).toEqual({ status: 503, error: POB2_RENEW_TEXT.ended });
    const rigs = [ok.r, kept.r, refused.r];
    const shown = JSON.stringify([
      answers,
      loaded,
      unsaved,
      ended,
      rigs.map((r) => [r.rows, r.lines]),
    ]);
    for (const token of TOKENS) {
      expect(shown).not.toContain(token);
    }
  });

  it('a body without access_token, refresh_token or a positive whole expires_in, a 5xx, a network failure or a body that is no JSON writes nothing', async () => {
    const body = (o: Readonly<Record<string, unknown>>): RenewalReply => ({
      status: 200,
      body: JSON.stringify(o),
    });
    const replies: RenewalReply[] = [
      body({ refresh_token: NEW_REFRESH, expires_in: 3600 }),
      body({ access_token: NEW_ACCESS, expires_in: 3600 }),
      body({ access_token: NEW_ACCESS, refresh_token: NEW_REFRESH }),
      body({ access_token: NEW_ACCESS, refresh_token: NEW_REFRESH, expires_in: 0 }),
      body({ access_token: NEW_ACCESS, refresh_token: NEW_REFRESH, expires_in: -5 }),
      body({ access_token: NEW_ACCESS, refresh_token: NEW_REFRESH, expires_in: 1.5 }),
      body({ access_token: NEW_ACCESS, refresh_token: NEW_REFRESH, expires_in: '3600' }),
      body({ access_token: 'short', refresh_token: NEW_REFRESH, expires_in: 3600 }),
      body({ access_token: `${NEW_ACCESS} x`, refresh_token: NEW_REFRESH, expires_in: 3600 }),
      { status: 200, body: 'not json' },
      { status: 503, body: '' },
      { status: 302, body: '' },
      { fail: 'network' },
    ];

    for (const reply of replies) {
      const w = world({ renewal: () => reply });
      expect(await w.renew()).toEqual(FAILED);
      expect([w.r.mem.text(SETTINGS), w.r.mem.paths()]).toEqual([EXPIRED, [SETTINGS]]);
      expect(w.r.mem.log).toEqual(['copy', `write ${w.r.mem.temps[0] ?? ''}`, 'request']);
    }
  });

  it('the token request carries a 10 s deadline: unanswered at 10000 ms it is aborted, nothing is written and the answer says the pass may be lost', async () => {
    const w = world({ renewal: () => 'hold' });

    const pending = w.renew();
    await flush();
    w.r.advance(9_999);
    const before = w.r.signals[0]?.aborted;
    w.r.advance(1);

    expect(await pending).toEqual({ ok: false, error: POB2_RENEW_TEXT.unsaved });
    expect([before, w.r.signals[0]?.aborted]).toEqual([false, true]);
    expect(w.r.mem.text(SETTINGS)).toBe(EXPIRED);
  });

  it('a missing tokenExpiry or lastRefreshToken attribute, one written twice, a refresh token other than the asked one, a failed copy, a failed temp write or an unknown process list sends nothing', async () => {
    const xmls = [
      EXPIRED.replace(`\ttokenExpiry="${String(NOW_SEC - 1)}"`, ''),
      EXPIRED.replace(`lastRefreshToken="${OLD_REFRESH}"`, ''),
      EXPIRED.replace('lastRealm="PC"', `lastToken="${OLD_ACCESS}"`),
      EXPIRED.replace(OLD_REFRESH, 'REFRESH-OTHER-0000'),
    ];
    const worlds = [
      ...xmls.map((settings) => world({ settings })),
      world({ copyFails: true }),
      world({ mem: { writeFails: true } }),
      world({ running: 'throws' }),
    ];

    for (const w of worlds) {
      expect(await w.renew()).toEqual(FAILED);
      expect(w.r.signals).toEqual([]);
      expect(w.r.mem.paths()).toEqual([SETTINGS]);
    }
  });

  it('a rename held once (EPERM) is done again and renews (review T1)', async () => {
    const w = world({ mem: { renameFails: 1 } });

    expect(await w.renew()).toEqual(RENEWED_OK);
    expect([w.r.mem.text(SETTINGS), w.r.mem.paths(), w.r.copies]).toEqual([
      RENEWED,
      [SETTINGS],
      [COPY_OLD],
    ]);
  });

  it('a read-back held once (EBUSY) is read again and the new file is kept (review T2)', async () => {
    const w = world({ mem: { readBusyAfterRename: 1 } });

    expect(await w.renew()).toEqual(RENEWED_OK);
    expect([w.r.mem.text(SETTINGS), w.r.copies]).toEqual([RENEWED, [COPY_OLD]]);
  });

  it('a final rename failure keeps the new pass in copies and the temp file, the load goes on, and the next call answers that it was not saved', async () => {
    const { r } = world({ mem: { renameFails: Infinity } });

    const first = await load(r);
    const next = errorOf(await load(r));

    expect(first.ok).toBe(true);
    expect(r.tokens).toEqual([OLD_REFRESH, NEW_ACCESS]);
    expect(r.copies).toEqual([COPY_OLD, COPY_NEW]);
    expect(r.mem.text(SETTINGS)).toBe(EXPIRED);
    expect(r.mem.paths()).toEqual(
      [SETTINGS, r.mem.temps[0] ?? ''].sort((a, b) => Number(a > b) - Number(a < b)),
    );
    expect(next).toEqual({ status: 503, error: POB2_RENEW_TEXT.unsaved });
    expect(POB2_RENEW_TEXT.unsaved).toBe(
      "PoB2's GGG pass was renewed but could not be saved into its settings: open Path of Building 2, Import tab, log in once",
    );
  });

  it('PoB2 opened during the renewal: no rename, the new pass in copies and a text naming it (review T4)', async () => {
    const w = world({ running: [false, true] });

    expect(await w.renew()).toEqual({ ok: false, error: POB2_RENEW_TEXT.opened });
    expect(POB2_RENEW_TEXT.opened).toBe(
      'PoB2 was opened during the renewal: close it and load again, or log in once in it',
    );
    expect([w.r.mem.text(SETTINGS), w.r.copies]).toEqual([EXPIRED, [COPY_OLD, COPY_NEW]]);
    expect(w.r.mem.log.some((l) => l.startsWith('rename'))).toBe(false);
  });

  it('after a saved renewal prunes the Settings copies to the newest three, the one it just wrote spared (R7)', async () => {
    const w = world();

    expect(await w.renew()).toEqual(RENEWED_OK);

    const [ask, ...more] = w.r.prunes;
    expect(more).toEqual([]);
    expect([ask?.target, ask?.spare, ask?.keep]).toEqual([SETTINGS, 'copy-1', 3]);
    const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
    expect(
      [EXPIRED, RENEWED, '<PathOfBuilding2><Build level="90"/></PathOfBuilding2>', 'not xml'].map(
        (text) => ask?.isCopy(encode(text)),
      ),
    ).toEqual([true, true, false, false]);
  });

  it('a prune that hangs is ended by its 5 s deadline and the renewal answers renewed and saved (R7, review W3)', async () => {
    const w = world({ pruneHangs: true });
    const answers: unknown[] = [];

    const pending = w.renew().then((a) => answers.push(a));
    await vi.waitFor(() => {
      expect(w.r.prunes).toHaveLength(1);
    });
    w.r.advance(4_999);
    await flush();
    const early = answers.length;
    w.r.advance(1);
    await pending;

    expect([early, answers]).toEqual([0, [RENEWED_OK]]);
    expect(w.r.prunes[0]?.signal.aborted).toBe(true);
    expect(w.r.prunes[0]?.maxBytes).toBe(1_048_576);
    expect([w.r.prunes.length, w.r.mem.text(SETTINGS), w.r.copies]).toEqual([
      1,
      RENEWED,
      [COPY_OLD],
    ]);
  });

  it('prunes nothing when the pass was not saved: refused, failed, unsaved, PoB2 open or opened (R7)', async () => {
    const worlds = [
      world({ renewal: () => ({ status: 400, body: '' }) }),
      world({ renewal: () => ({ status: 500, body: '' }) }),
      world({ mem: { renameFails: Infinity } }),
      world({ mem: { afterRename: () => OTHERS } }),
      world({ running: true }),
      world({ running: [false, true] }),
    ];

    for (const w of worlds) {
      await w.renew();
      expect(w.r.prunes).toEqual([]);
    }
  });

  it('after a failure five calls within 60 s answer the failed text with one request and one copy; after 60 s it asks again (review T5)', async () => {
    const w = world({ renewal: () => ({ status: 500, body: '' }) });

    const answers = [];
    for (let i = 0; i < 5; i += 1) {
      answers.push(await w.renew());
      w.r.advance(11_999);
    }
    const counts = [w.r.signals.length, w.r.copies.length];
    w.r.advance(5);
    await w.renew();

    expect(answers).toEqual(Array.from({ length: 5 }, () => FAILED));
    expect(counts).toEqual([1, 1]);
    expect(w.r.signals).toHaveLength(2);
  });
});

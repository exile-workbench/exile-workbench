// @layer module. S35 R3-R5, R7 through the daemon's server: the PoE2 character doors over a temp Settings.xml and a fake
// OAuth host, the token canary nowhere in an answer, a row or /v1/status, and the doors' 503 while no OAuth transport is wired.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentCharactersStore, AgentCharacterRow } from '@exile-workbench/store';
import type { OAuthCall, TradeTransport } from '@exile-workbench/trade';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFsAdapter } from '../../../adapters/fs.ts';
import type { BaseContext } from '../../../define-module.ts';
import { testModuleContext } from '../../../module-context.testing.ts';
import { serveAgent } from '../agent.testing.ts';
import { NOT_WIRED, pob2RunningOf, processCheckOf, pruneCopiesOf } from './route.ts';

const TOKEN = 'TOKEN-CANARY-route-8c2f71';
const fs = createFsAdapter();
const dir = join(tmpdir(), `ew-route-characters-${String(process.pid)}`);
const SETTINGS = join(dir, 'src', 'Settings.xml');
// stillClock's wall is 1_800_000_000_000 ms: the token expires an hour later.
const XML = `<?xml version="1.0"?>\n<PathOfBuilding2>\n\t<Accounts lastToken="${TOKEN}" tokenExpiry="1800003600"/>\n</PathOfBuilding2>\n`;

beforeAll(async () => {
  await fs.makeDir(join(dir, 'src'));
  await fs.writeBytes(SETTINGS, new TextEncoder().encode(XML));
});

afterAll(async () => {
  await fs.removeFile(SETTINGS);
});

type Reply = { readonly status: number; readonly body: string };

const unused = (): never => {
  throw new Error('not used');
};

const fakeArchive = (rows: AgentCharacterRow[]): AgentCharactersStore => ({
  insert: async (row) => {
    rows.push({ ...row, id: rows.length + 1 });
    return await Promise.resolve({ ok: true, value: rows.length });
  },
  freshOf: () => ({ ok: true, value: null }),
});

type Rig = {
  readonly reply: () => Reply;
  readonly dataDir?: string;
  readonly sent: string[];
  readonly rows: AgentCharacterRow[];
  readonly wired: boolean;
  readonly streams: string[];
};

const contextOf = (o: Rig): Partial<BaseContext> => {
  const base = testModuleContext('agent');
  const oauth = (call: OAuthCall): TradeTransport => ({
    identity: { id: 'own', account: null, exit: 'direct' },
    send: async (req) => {
      o.sent.push(`${req.path} ${call.token === TOKEN ? 'token' : 'other'}`);
      const r = o.reply();
      const body = new TextEncoder().encode(r.body);
      return await Promise.resolve({ ok: true, value: { status: r.status, headers: {}, body } });
    },
  });
  const searches = { insert: unused, newestAnchor: unused, newestNear: unused, rowsOf: unused };
  return {
    ...(o.dataDir === undefined ? {} : { dataDir: o.dataDir }),
    trade: { ...base.trade, oauth: o.wired ? oauth : null },
    store: {
      ...base.store,
      archive: {
        ...base.store.archive,
        appendLine: async (stream) => {
          o.streams.push(stream);
          return Promise.resolve({ ok: true, value: { file: 'f', offset: 0, length: 1 } });
        },
      },
      agent: { searches, characters: fakeArchive(o.rows) },
    },
  };
};

const serve = async (
  reply: () => Reply,
  o: {
    readonly wired: boolean;
    readonly settings?: string;
    readonly dataDir?: string;
    readonly pob2Runs?: boolean;
  },
) => {
  const sent: string[] = [];
  const rows: AgentCharacterRow[] = [];
  const streams: string[] = [];
  const asked: (readonly string[])[] = [];
  const served = await serveAgent({
    agentContext: {
      ...contextOf({
        reply,
        sent,
        rows,
        wired: o.wired,
        streams,
        ...(o.dataDir === undefined ? {} : { dataDir: o.dataDir }),
      }),
      // The machine's own process list takes a second, more under load, and an open PoB2 would hold the renewal back.
      processRunning: async (names) => {
        asked.push(names);
        return Promise.resolve(o.pob2Runs === true);
      },
    },
    agentSettings: { pob2Settings: o.settings ?? SETTINGS },
    peers: {
      bankAcquire: async () => await Promise.resolve({ kind: 'granted' }),
      bankObserve: () => ({ observed: true, burned: 0 }),
    },
  });
  return { served, sent, rows, streams, asked };
};

const ONE = '/v1/agent/character?game=poe2&name=Character1';

describe('secrets', () => {
  it('a token canary echoed in a 400 and a 500 body, one across byte 200, appears in no answer, row or status; a 401 answers the expired text and a 403 the refused text, one send each', async () => {
    const replies: Reply[] = [
      { status: 400, body: `{"error":"${'p'.repeat(190)}${TOKEN}"}` },
      { status: 500, body: `oops ${TOKEN}` },
      { status: 401, body: TOKEN },
      { status: 403, body: `<html>${TOKEN}</html>` },
    ];
    let next = 0;
    const { served, sent, rows } = await serve(() => replies[next++] ?? { status: 500, body: '' }, {
      wired: true,
    });

    const answers: (readonly [number, unknown])[] = [];
    for (let i = 0; i < replies.length; i += 1) {
      const res = await served.call({ method: 'GET', url: ONE });
      answers.push([res.statusCode, res.json()]);
    }
    const status = await served.call({ method: 'GET', url: '/v1/status' });

    expect(answers.map(([code]) => code)).toEqual([400, 502, 503, 503]);
    expect(JSON.stringify(answers[2]?.[1])).toContain("PoB2's GGG login expired");
    expect(JSON.stringify(answers[3]?.[1])).toContain("GGG refused PoB2's login (403)");
    expect(sent).toEqual(Array.from({ length: 4 }, () => '/character/poe2/Character1 token'));
    expect(rows).toHaveLength(4);
    expect(status.json()).toMatchObject({
      agent: { characterCallsThisHour: 4, characterCap: 20 },
    });
    for (const canary of [TOKEN, TOKEN.slice(0, 10)]) {
      expect(JSON.stringify([answers, rows, status.json()])).not.toContain(canary);
    }
    await served.app.close();
  });
});

describe('answers', () => {
  it('with no OAuth transport the PoE2 doors answer 503 not wired and send nothing', async () => {
    const { served, sent } = await serve(() => ({ status: 200, body: '{}' }), { wired: false });

    const one = await served.call({ method: 'GET', url: ONE });
    const list = await served.call({ method: 'GET', url: '/v1/agent/characters?game=poe2' });

    expect([one.statusCode, one.json()]).toEqual([503, { ok: false, error: NOT_WIRED }]);
    expect([list.statusCode, list.json()]).toEqual([503, { ok: false, error: NOT_WIRED }]);
    expect(sent).toEqual([]);
    await served.app.close();
  });
});

describe('archive line (S34 R8)', () => {
  it("each character call writes one agent/characters line through the module's one appender", async () => {
    const { served, streams } = await serve(() => ({ status: 500, body: 'oops' }), { wired: true });

    await served.call({ method: 'GET', url: ONE });
    await served.call({ method: 'GET', url: ONE });

    await expect.poll(() => streams).toEqual(['agent/characters', 'agent/characters']);
    await served.app.close();
  });
});

describe('name boundary (review C1)', () => {
  it('a PoE2 name of dots answers 400 before any grant, allowance turn or row; a/../b and a name with ? or # never leave /character/poe2', async () => {
    const { served, sent, rows } = await serve(() => ({ status: 200, body: '{"character":{}}' }), {
      wired: true,
    });
    const one = (name: string) => `/v1/agent/character?game=poe2&name=${name}`;

    const dots = [];
    for (const name of ['.', '..', '%2e%2e']) {
      const res = await served.call({ method: 'GET', url: one(name) });
      dots.push([res.statusCode, res.json()]);
    }
    const slash = await served.call({ method: 'GET', url: one(encodeURIComponent('a/../b')) });
    const marks = await served.call({ method: 'GET', url: one(encodeURIComponent('a?b#c')) });
    const status = await served.call({ method: 'GET', url: '/v1/status' });

    expect(dots).toEqual(
      ['.', '..', '..'].map(() => [
        400,
        { ok: false, error: 'bad agent character: name is not a character name' },
      ]),
    );
    // Review W7: a/../b encodes to a `%2F` path the transport refuses, so the door answers 400 before the grant; the
    // name with ? and # stays one encoded segment and reaches the fake GGG (its body is no character, so 502).
    expect(sent).toEqual(['/character/poe2/a%3Fb%23c token']);
    expect([slash.statusCode, slash.json(), marks.statusCode, rows.length]).toEqual([
      400,
      { ok: false, error: 'bad agent character: name is not a character name' },
      502,
      // The reached name writes its row; the refused one writes its 400 row too (S35 R9: a refusal is a row).
      2,
    ]);
    expect(status.json()).toMatchObject({ agent: { characterCallsThisHour: 1 } });
    await served.app.close();
  });
});

describe('the PoB2 process read (S46 review W3)', () => {
  it("asks for the exes of PoB2's folder and of its runtime folder with both known names; with neither folder the known names alone, and an answer it is given stands", async () => {
    const asked: (readonly string[])[] = [];
    const fake = (
      dirs: Readonly<Record<string, readonly string[]>>,
      o: { readonly running: boolean },
    ) => ({
      listNames: async (path: string) => await Promise.resolve(dirs[path] ?? []),
      processRunning: async (names: readonly string[]) => {
        asked.push(names);
        return await Promise.resolve(o.running);
      },
    });
    const at = 'C:\\pob2\\src\\Settings.xml';
    const folders = {
      'C:\\pob2': ['Path of Building-PoE2.exe', 'lua51.dll'],
      'C:\\pob2\\runtime': ['Path{space}of{space}Building-PoE2.exe', 'Update.exe'],
    };

    const answers = [
      await pob2RunningOf(fake(folders, { running: false }))(at),
      await pob2RunningOf(fake({}, { running: false }))(at),
      await pob2RunningOf(fake({}, { running: true }))(at),
    ];

    expect(answers).toEqual([false, false, true]);
    expect(asked.slice(0, 2)).toEqual([
      ['Path of Building-PoE2.exe', 'Path{space}of{space}Building-PoE2.exe', 'Update.exe'],
      ['Path{space}of{space}Building-PoE2.exe', 'Path of Building-PoE2.exe'],
    ]);
  });
});

describe("the renewal of PoB2's pass (S46 R2, R7)", () => {
  const REFRESH = 'REFRESH-CANARY-route-41d0';
  const NEW = 'ACCESS-CANARY-route-9a6e';
  const NEXT = 'REFRESH-NEXT-route-0000';
  // stillClock's wall is 1_800_000_000_000 ms: the pass ended a second ago.
  const OLD = `<?xml version="1.0"?>\r\n<PathOfBuilding2>\r\n\t<Accounts lastToken="${TOKEN}" lastRefreshToken="${REFRESH}" tokenExpiry="1799999999"/>\r\n</PathOfBuilding2>\r\n`;
  const BUILD = '<PathOfBuilding2><Build/></PathOfBuilding2>';

  /** One load over an expired Settings.xml in `<dir>\<name>`, the copies folder holding `earlier`; all read before cleanup. */
  const renewIn = async (
    name: string,
    earlier: Readonly<Record<string, string>>,
    pob2Runs?: true,
  ) => {
    const renewDir = join(dir, name);
    const settings = join(renewDir, 'src', 'Settings.xml');
    const copiesDir = join(renewDir, 'data', 'pob', 'copies');
    await fs.makeDir(join(renewDir, 'src'));
    await fs.writeBytes(settings, new TextEncoder().encode(OLD));
    await fs.makeDir(copiesDir);
    for (const [file, text] of Object.entries(earlier)) {
      await fs.writeBytes(join(copiesDir, file), new TextEncoder().encode(text));
    }
    const answer = { access_token: NEW, refresh_token: NEXT, expires_in: 36_000 };
    const replies: Reply[] = [
      { status: 200, body: JSON.stringify(answer) },
      { status: 200, body: '{"character":{"name":"Character1"}}' },
    ];
    let next = 0;
    const { served, sent, rows, asked } = await serve(
      () => replies[next++] ?? { status: 500, body: '' },
      {
        wired: true,
        settings,
        dataDir: join(renewDir, 'data'),
        ...(pob2Runs === undefined ? {} : { pob2Runs }),
      },
    );
    try {
      const res = await served.call({ method: 'GET', url: ONE });
      const copies = new Set(await fs.listNames(copiesDir));
      const fresh = [...copies].find((file) => !(file in earlier));
      return {
        res,
        sent,
        rows,
        asked,
        copies,
        now: new TextDecoder().decode(await fs.readBytes(settings)),
        fresh:
          fresh === undefined
            ? 'none'
            : new TextDecoder().decode(await fs.readBytes(join(copiesDir, fresh))),
        src: await fs.listNames(join(renewDir, 'src')),
      };
    } finally {
      await served.app.close();
      for (const file of await fs.listNames(copiesDir)) {
        await fs.removeFile(join(copiesDir, file));
      }
      await fs.removeFile(settings);
    }
  };

  it('an expired pass with a refresh token is renewed through the guarded OAuth transport, written back after a copy in the data folder, and the load goes on', async () => {
    const run = await renewIn('renew', {});

    expect(run.sent).toEqual(['/oauth/token other', '/character/poe2/Character1 other']);
    expect(run.now).toBe(
      OLD.replace(TOKEN, NEW).replace(REFRESH, NEXT).replace('1799999999', '1800036000'),
    );
    expect([run.copies.size, run.fresh]).toEqual([1, OLD]);
    expect(run.src).toEqual(['Settings.xml']);
    for (const canary of [TOKEN, REFRESH, NEW, NEXT]) {
      expect(JSON.stringify([run.res.json(), run.rows])).not.toContain(canary);
    }
  });

  it('while PoB2 runs the expired pass is not renewed: nothing is sent and Settings.xml stays (D-S46-2)', async () => {
    const run = await renewIn('held', {}, true);

    expect(run.asked).not.toEqual([]);
    expect(run.sent).toEqual([]);
    expect([run.now, run.copies.size]).toEqual([OLD, 0]);
  });

  it('after the renewal only the newest three Settings copies stay, the new one among them; a build copy of the same name and another build copy stay (R7)', async () => {
    const run = await renewIn('prune', {
      'Settings.20261216T010000Z.xml': OLD,
      'Settings.20261217T010000Z.xml': OLD,
      'Settings.20261217T010000Z.2.xml': OLD,
      'Settings.20261101T000000Z.xml': BUILD,
      'orb.20261101T000000Z.xml': BUILD,
    });

    expect([run.copies, run.fresh]).toEqual([
      new Set([
        'Settings.20261101T000000Z.xml',
        'Settings.20261217T010000Z.2.xml',
        'Settings.20261217T010000Z.xml',
        'Settings.20270115T080000Z.xml',
        'orb.20261101T000000Z.xml',
      ]),
      OLD,
    ]);
  });

  it('a copy the prune cannot remove is logged with its path and code only, never its bytes (R7, review W2)', async () => {
    const warned: unknown[] = [];
    const copies = join('C:\\data', 'pob', 'copies');
    const names = ['Settings.20261216T010000Z.xml', 'Settings.20261217T010000Z.xml'];
    const files = {
      listNames: async () => await Promise.resolve(names),
      fileStamp: async () => await Promise.resolve({ sizeBytes: OLD.length, modifiedAtMs: 0 }),
      readBytes: async () => await Promise.resolve(new TextEncoder().encode(OLD)),
      removeFile: async () => {
        await Promise.resolve();
        throw Object.assign(new Error(`EPERM: ${OLD}`), { code: 'EPERM' });
      },
    };
    const logger = { warn: (...args: unknown[]) => warned.push(args) };

    await pruneCopiesOf(files, { dataDir: 'C:\\data', logger })({
      target: 'C:\\pob2\\src\\Settings.xml',
      spare: join(copies, 'Settings.20261218T010000Z.xml'),
      keep: 1,
      isCopy: () => true,
      maxBytes: 1_048_576,
      signal: new AbortController().signal,
    });

    expect(warned).toEqual(
      names
        .toReversed()
        .map((file) => [
          { path: join(copies, file), reason: 'EPERM' },
          'an old copy of PoB2 Settings.xml was not removed',
        ]),
    );
    expect(JSON.stringify(warned)).not.toContain(TOKEN);
  });
});

describe('the process check of the renewal', () => {
  it("is the machine's own when the context names none, and the context's when it does", () => {
    const given = async () => await Promise.resolve(false);
    expect(processCheckOf({}, fs)).toBe(fs.processRunning);
    expect(processCheckOf({ processRunning: given }, fs)).toBe(given);
  });
});

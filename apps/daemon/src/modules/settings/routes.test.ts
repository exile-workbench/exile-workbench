// @layer module. S16 AC1, AC3 to AC7: GET /settings from memory, PUT /settings/:section over the real store's settings.json in a temp folder, through the daemon's server and its guards.
import { mkdir, mkdtemp, readFile, rm, rmdir } from 'node:fs/promises'; // eslint-disable-line no-restricted-imports -- AC3 to AC7 read the real settings.json bytes the store writes in a temp folder
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ApiErrorSchema,
  SettingsAnswerSchema,
  SettingsPutAnswerSchema,
  parseJson,
  parseJsonText,
  type ApiError,
  type SettingsAnswer,
} from '@exile-workbench/contracts';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Clock } from '../../adapters/clock.ts';
import { createBus } from '../../bus.ts';
import type { SettingsFile } from '../../define-module.ts';
import { createServer } from '../../http/server.ts';
import { MODULES } from '../../modules.ts';
import { testSettingsFile } from '../../settings-file.testing.ts';
import { createStoreLog, openDaemonStore, settingsSchemasOf } from '../../start/store.ts';
import { registerSettingsRoutes } from './routes.ts';
import { sectionsOf } from './sections.ts';

const PORT = 17863;
const TOKEN = 'c3'.repeat(32);
const HOST = `127.0.0.1:${String(PORT)}`;
const SCHEMAS = settingsSchemasOf(MODULES);
// One store open per case, under gate load.
const TEST_TIMEOUT_MS = 60_000;
const BODY_LIMIT = 65_536;

const clock = {
  nowMs: () => 1_800_000_000_000,
  monoMs: () => 0,
  sleep: async () => Promise.resolve(),
  setTimer: () => () => undefined,
  random: () => 0,
  runId: () => 'e'.repeat(32),
} as const satisfies Clock;

const PRICE_API = { trade: { collapse: 'api', currency: null, listed: null } } as const;
const PRICE_APP = { trade: { collapse: 'app', currency: null, listed: null } } as const;

type Rig = {
  readonly app: FastifyInstance;
  /** The store's resolved writes and the bus frames, in the order they happened. */
  readonly events: readonly string[];
  readonly fileText: () => Promise<string>;
  readonly dataDir: string;
};

const serverOver = async (file: SettingsFile, events: string[]): Promise<FastifyInstance> => {
  const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
  const bus = createBus({
    nowMs: () => 0,
    log: { warn: () => undefined, info: () => undefined },
  }).contextFor('settings');
  bus.subscribe((frame) => {
    if (frame.type === 'event') {
      events.push(`${frame.kind} ${JSON.stringify(frame.data)}`);
    }
  });
  await registerSettingsRoutes(app, {
    file,
    sections: sectionsOf(file.schemas),
    publish: bus.publish,
  });
  await app.ready();
  return app;
};

type Put = {
  readonly section: string;
  readonly body: string;
  readonly token?: string | null;
  readonly type?: string;
  readonly origin?: string;
};

const put = async (app: FastifyInstance, p: Put): Promise<LightMyRequestResponse> =>
  app.inject({
    method: 'PUT',
    url: `/settings/${p.section}`,
    headers: {
      host: HOST,
      'content-type': p.type ?? 'application/json',
      ...(p.token === null ? {} : { 'x-apt-token': p.token ?? TOKEN }),
      ...(p.origin === undefined ? {} : { origin: p.origin }),
    },
    payload: p.body,
  });

const getSettings = async (app: FastifyInstance): Promise<SettingsAnswer> => {
  const res = await app.inject({
    method: 'GET',
    url: '/settings',
    headers: { host: HOST, 'x-apt-token': TOKEN },
  });
  expect(res.statusCode).toBe(200);
  const parsed = parseJson(res.body, SettingsAnswerSchema, 'SettingsAnswer');
  if (!parsed.ok) {
    throw new Error('GET /settings does not answer a SettingsAnswer');
  }
  return parsed.value;
};

const apiError = (res: LightMyRequestResponse): ApiError => {
  const parsed = parseJson(res.body, ApiErrorSchema, 'ApiError');
  if (!parsed.ok) {
    throw new Error(`answer ${String(res.statusCode)} is not an ApiError: ${res.body}`);
  }
  return parsed.value;
};

/** An attack's answer: its status, the ApiError code (null for a guard's own body) and `details.path`. */
type Answered = readonly [number, string | null, string | null];

const answeredOf = (res: LightMyRequestResponse): Answered => {
  const parsed = parseJson(res.body, ApiErrorSchema, 'ApiError');
  return parsed.ok
    ? [res.statusCode, parsed.value.code, parsed.value.details?.['path'] ?? null]
    : [res.statusCode, null, null];
};

const valueOf = (answer: SettingsAnswer, name: string): unknown =>
  answer.sections.find((section) => section.name === name)?.value;

describe('PUT /settings', () => {
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const close of closers.splice(0).toReversed()) {
      await close();
    }
  });

  const realRig = async (): Promise<Rig> => {
    const dataDir = await mkdtemp(join(tmpdir(), 'ew-settings-'));
    closers.push(async () => rm(dataDir, { recursive: true, force: true }));
    const opened = await openDaemonStore({
      dataDir,
      clock,
      modules: MODULES,
      log: createStoreLog(),
      tailRepair: false,
    });
    if (!opened.ok) {
      throw new Error(`${opened.error.reason}: ${opened.error.detail}`);
    }
    const store = opened.value;
    closers.push(store.close);
    const events: string[] = [];
    const file: SettingsFile = {
      read: store.settings.read,
      schemas: SCHEMAS,
      update: async (section, next) => {
        const written = await store.settings.update(section, next);
        events.push(`written ${section} ${String(written.ok)}`);
        return written;
      },
    };
    const app = await serverOver(file, events);
    closers.push(async () => app.close());
    return {
      app,
      events,
      dataDir,
      fileText: async () => readFile(join(dataDir, 'settings.json'), 'utf8'),
    };
  };

  it(
    'price answers restartNeeded false, the file holds it, and settings.changed price follows the resolved write',
    async () => {
      const rig = await realRig();
      const res = await put(rig.app, { section: 'price', body: JSON.stringify(PRICE_API) });
      expect(res.statusCode).toBe(200);
      expect(parseJson(res.body, SettingsPutAnswerSchema, 'SettingsPutAnswer')).toEqual({
        ok: true,
        value: { ok: true, restartNeeded: false },
      });
      const doc = parseJsonText(await rig.fileText());
      expect(doc).toMatchObject({ ok: true, value: { v: 1, price: PRICE_API } });
      expect(rig.events).toEqual(['written price true', 'settings.changed {"section":"price"}']);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'trade and daemon answer restartNeeded true',
    async () => {
      const rig = await realRig();
      const trade = await put(rig.app, {
        section: 'trade',
        body: JSON.stringify({ contact: 'me@example.com', poe2League: 'Forbidden Rites' }),
      });
      const daemon = await put(rig.app, {
        section: 'daemon',
        body: JSON.stringify({ keepRunning: true }),
      });
      expect([trade.statusCode, daemon.statusCode]).toEqual([200, 200]);
      expect([trade.json(), daemon.json()]).toEqual([
        { ok: true, restartNeeded: true },
        { ok: true, restartNeeded: true },
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'S38 AC15: a trade contact that is no plain e-mail answers 400 at contact and writes nothing, an empty one takes it back, and a bad one already stored still reads',
    async () => {
      const rig = await realRig();
      const puts = async (contact: string): Promise<Answered> =>
        answeredOf(await put(rig.app, { section: 'trade', body: JSON.stringify({ contact }) }));
      expect(await puts('just a name')).toEqual([400, 'bad_request', 'contact']);
      expect(rig.events).toEqual([]);
      expect((await puts('me@example.com'))[0]).toBe(200);
      expect((await puts(''))[0]).toBe(200);
      expect(SCHEMAS.get('trade')?.safeParse({ contact: 'just a name' }).success).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a store.write refusal answers 500 internal_error and GET keeps the old value',
    async () => {
      const rig = await realRig();
      expect(
        (await put(rig.app, { section: 'price', body: JSON.stringify(PRICE_APP) })).statusCode,
      ).toBe(200);
      // The temp file's path is a folder: the store's write of it fails, the published value stays.
      const tmp = join(rig.dataDir, 'settings.json.tmp');
      await mkdir(tmp);
      const res = await put(rig.app, { section: 'price', body: JSON.stringify(PRICE_API) });
      await rmdir(tmp);
      expect(res.statusCode).toBe(500);
      expect(apiError(res)).toMatchObject({
        code: 'internal_error',
        details: { code: 'store.write' },
      });
      expect(valueOf(await getSettings(rig.app), 'price')).toEqual(PRICE_APP);
      expect(rig.events).toEqual([
        'written price true',
        'settings.changed {"section":"price"}',
        'written price false',
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'two concurrent trade writes both answer 200 and the file holds the second',
    async () => {
      const rig = await realRig();
      const first = { contact: 'me@example.com', poe2League: 'Forbidden Rites' };
      const second = { contact: 'other@example.com', ownAccounts: ['Me#1234'] };
      const answers = await Promise.all([
        put(rig.app, { section: 'trade', body: JSON.stringify(first) }),
        put(rig.app, { section: 'trade', body: JSON.stringify(second) }),
      ]);
      expect(answers.map((res) => res.statusCode)).toEqual([200, 200]);
      const doc = parseJsonText(await rig.fileText());
      expect(doc).toMatchObject({ ok: true, value: { trade: second } });
      expect(doc).not.toMatchObject({ value: { trade: { poe2League: 'Forbidden Rites' } } });
    },
    TEST_TIMEOUT_MS,
  );
});

describe('PUT /settings attack', () => {
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const close of closers.splice(0).toReversed()) {
      await close();
    }
  });

  it(
    'no token 401, foreign Origin 403, text/plain 415, 65537 bytes 413, __proto__ constructor unknown 404, a __proto__ body 400 with no pollution, array null string 400, daemon port 80 400 at port, price trade.extra 400, and the file byte-identical after each',
    async () => {
      const dataDir = await mkdtemp(join(tmpdir(), 'ew-settings-attack-'));
      closers.push(async () => rm(dataDir, { recursive: true, force: true }));
      const opened = await openDaemonStore({
        dataDir,
        clock,
        modules: MODULES,
        log: createStoreLog(),
        tailRepair: false,
      });
      if (!opened.ok) {
        throw new Error(`${opened.error.reason}: ${opened.error.detail}`);
      }
      closers.push(opened.value.close);
      const writes: string[] = [];
      const file: SettingsFile = {
        read: opened.value.settings.read,
        schemas: SCHEMAS,
        update: async (section, next) => {
          writes.push(section);
          return opened.value.settings.update(section, next);
        },
      };
      const events: string[] = [];
      const app = await serverOver(file, events);
      closers.push(async () => app.close());
      expect(
        (await put(app, { section: 'price', body: JSON.stringify(PRICE_APP) })).statusCode,
      ).toBe(200);
      const before = await readFile(join(dataDir, 'settings.json'));

      const tooLarge = `{"trade":"${'x'.repeat(BODY_LIMIT + 1 - '{"trade":""}'.length)}"}`;
      expect(Buffer.byteLength(tooLarge)).toBe(BODY_LIMIT + 1);
      const api = JSON.stringify(PRICE_API);
      const extra = JSON.stringify({ trade: { ...PRICE_API.trade, extra: 1 } });
      const cases: readonly (readonly [Put, Answered])[] = [
        [{ section: 'price', body: api, token: null }, [401, null, null]],
        [{ section: 'price', body: api, origin: 'http://evil.example' }, [403, null, null]],
        [
          { section: 'price', body: api, type: 'text/plain' },
          [415, 'unsupported_media_type', null],
        ],
        [{ section: 'price', body: tooLarge }, [413, 'payload_too_large', null]],
        [{ section: '__proto__', body: '{}' }, [404, 'not_found', null]],
        [{ section: 'constructor', body: '{}' }, [404, 'not_found', null]],
        [{ section: 'unknown', body: '{}' }, [404, 'not_found', null]],
        [{ section: 'price', body: '{"__proto__":{"x":1}}' }, [400, 'bad_request', null]],
        [{ section: 'price', body: '[]' }, [400, 'bad_request', '']],
        [{ section: 'price', body: 'null' }, [400, 'bad_request', '']],
        [{ section: 'price', body: '"text"' }, [400, 'bad_request', '']],
        [{ section: 'daemon', body: '{"port":80}' }, [400, 'bad_request', 'port']],
        [{ section: 'price', body: extra }, [400, 'bad_request', 'trade']],
      ];
      const answered: Answered[] = [];
      const unchanged: boolean[] = [];
      for (const [attack] of cases) {
        answered.push(answeredOf(await put(app, attack)));
        unchanged.push((await readFile(join(dataDir, 'settings.json'))).equals(before));
      }
      expect(answered).toEqual(cases.map(([, expected]) => expected));
      expect(unchanged.every(Boolean)).toBe(true);
      const plain: Readonly<Record<string, unknown>> = {};
      expect(plain['x']).toBeUndefined();
      // Only the first, valid write reached the store.
      expect(writes).toEqual(['price']);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('GET /settings', () => {
  it('lists daemon then the modules in order, leaves lifecycle out, gives price properties.trade and an absent section {}, and reads no file', async () => {
    // An in-memory document: the route answers from `read()` alone, there is no file to read.
    const doc = { v: 1, daemon: { port: 17900 }, price: PRICE_API } as const;
    let reads = 0;
    const memory = testSettingsFile(doc, SCHEMAS);
    const file: SettingsFile = {
      ...memory,
      read: () => {
        reads += 1;
        return memory.read();
      },
    };
    const app = await serverOver(file, []);
    const answer = await getSettings(app);
    await app.close();
    const names = answer.sections.map((section) => section.name);
    expect(names[0]).toBe('daemon');
    expect([...SCHEMAS.keys()].filter((name) => names.includes(name))).toEqual(names);
    expect(names).toEqual(expect.arrayContaining(['daemon', 'trade', 'price']));
    expect(names).not.toContain('lifecycle');
    const price = answer.sections.find((section) => section.name === 'price');
    expect(price?.schema?.['properties']).toHaveProperty('trade');
    expect(price?.value).toEqual(PRICE_API);
    expect(price?.restartNeeded).toBe(false);
    expect(valueOf(answer, 'daemon')).toEqual({ port: 17900 });
    expect(valueOf(answer, 'trade')).toEqual({});
    expect(
      answer.sections.filter((section) => section.name !== 'price').every((s) => s.restartNeeded),
    ).toBe(true);
    expect(reads).toBeGreaterThan(0);
  });

  it('a section whose schema conversion throws is listed with schema null and its value (AC2)', async () => {
    const throwingDefault = (): string => {
      throw new Error('no default');
    };
    const schemas = new Map<string, z.ZodType>([
      ['shaped', z.strictObject({ name: z.string() })],
      ['broken', z.strictObject({ label: z.string().default(throwingDefault) })],
    ]);
    const app = await serverOver(
      testSettingsFile({ v: 1, broken: { label: 'kept' } }, schemas),
      [],
    );
    const answer = await getSettings(app);
    await app.close();
    expect(answer.sections[1]).toEqual({
      name: 'broken',
      schema: null,
      value: { label: 'kept' },
      restartNeeded: true,
    });
  });
});

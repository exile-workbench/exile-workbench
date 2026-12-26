// @layer module. S16 R2, AC28: the composed daemon (runMain) over a temp data folder hands every module one settings reader over the store's published document, and the writer only to the module named settings.
// eslint-disable-next-line no-restricted-imports -- the test builds and removes its own temp data folder, writes its settings.json and reads its token
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { LOOPBACK_TIMEOUT_MS, loopbackFetch } from '@exile-workbench/config/testing';
import { runMain } from './compose.ts';
import { defineModule, type SettingsFile, type SettingsFileReader } from './define-module.ts';
import { lifecycleModule } from './modules/lifecycle/index.ts';

const SRC = fileURLToPath(new URL('./', import.meta.url));
const READY = /daemon\.ready: 127\.0\.0\.1:(\d+)/;
// One in-process daemon start and stop over a fresh store, under gate load.
const TEST_TIMEOUT_MS = 30_000;
const DOC = { v: 1, alpha: { level: 3 } } as const;

type Seen = Map<string, SettingsFileReader | SettingsFile>;

// A module that only keeps the settingsFile its context carries.
const probe = (name: string, seen: Seen) =>
  defineModule({
    name,
    dependsOn: [],
    optional: false,
    settings: z.strictObject({ level: z.number().optional() }),
    register: async (ctx) => {
      seen.set(name, ctx.settingsFile);
      return Promise.resolve({});
    },
  });

// Starts the daemon over `dataDir` with the probes alpha and settings and the lifecycle module, answers what each saw once ready, then stops it.
const contextsOf = async (dataDir: string): Promise<Seen> => {
  const seen: Seen = new Map();
  const out: string[] = [];
  const port = Promise.withResolvers<number>();
  const exited = runMain({
    argv: ['--data-dir', dataDir, '--port', '0'],
    localAppData: undefined,
    mainDir: SRC,
    // lifecycle serves POST /shutdown, the stop this test sends.
    modules: [probe('alpha', seen), probe('settings', seen), lifecycleModule],
    build: { version: '0.0.0', revision: 'test' },
    trade: {
      transports: [],
    },
    http: async () => Promise.reject(new Error('no network in tests')),
    gameData: { dir: SRC, bundleUrl: new URL('./no-ee2-core.mjs', import.meta.url) },
    hubDir: 'ew-test-no-hub',
    io: {
      stdout: (text) => {
        out.push(text);
        const found = READY.exec(out.join(''))?.[1];
        if (found !== undefined) {
          port.resolve(Number(found));
        }
      },
      stderr: () => undefined,
    },
  });
  exited.then(
    (code) => {
      port.reject(new Error(`daemon exited ${String(code)} before ready`));
    },
    (error: unknown) => {
      port.reject(error);
    },
  );
  const bound = await port.promise;
  const token = await readFile(join(dataDir, 'daemon-token'), 'ascii');
  await loopbackFetch(bound, `/shutdown`, {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
    method: 'POST',
    headers: { 'x-apt-token': token },
  });
  expect(await exited).toBe(0);
  return seen;
};

describe('settings file in the context', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const dir of dirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });
  const freshDir = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'ew-compose-settings-'));
    dirs.push(dir);
    await writeFile(join(dir, 'settings.json'), JSON.stringify(DOC), 'utf8');
    return dir;
  };

  it(
    "every module's ctx.settingsFile reads the store's published document and lists daemon, the modules, then plugins",
    async () => {
      const seen = await contextsOf(await freshDir());
      expect([...seen.keys()]).toEqual(['alpha', 'settings']);
      for (const file of seen.values()) {
        expect(file.read()).toMatchObject(DOC);
        expect([...file.schemas.keys()]).toEqual([
          'daemon',
          'alpha',
          'settings',
          'lifecycle',
          'plugins',
        ]);
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "only the settings module's ctx.settingsFile carries update, every other module's only read and schemas",
    async () => {
      const seen = await contextsOf(await freshDir());
      expect(new Set(Object.keys(seen.get('settings') ?? {}))).toEqual(
        new Set(['read', 'schemas', 'update']),
      );
      expect(new Set(Object.keys(seen.get('alpha') ?? {}))).toEqual(new Set(['read', 'schemas']));
    },
    TEST_TIMEOUT_MS,
  );
});

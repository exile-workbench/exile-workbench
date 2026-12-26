// @layer module. S31 AC11, R11: the composed daemon's screen registry once My market, Sales, Stash, Snapshots and Economy hold PoE1 data.
// eslint-disable-next-line no-restricted-imports -- the test builds and removes its own temp data folder and reads its token
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOOPBACK_TIMEOUT_MS, loopbackFetch } from '@exile-workbench/config/testing';
import { HubScreensAnswerSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { runMain } from './compose.ts';
import { MODULES } from './modules.ts';

const SRC = fileURLToPath(new URL('./', import.meta.url));
const READY = /daemon\.ready: 127\.0\.0\.1:(\d+)/u;
// One in-process daemon start and stop over a fresh store, under gate load.
const TEST_TIMEOUT_MS = 30_000;

/** GET /hub/screens of a daemon over a fresh data folder, stopped before it answers. */
const registeredScreens = async (dataDir: string) => {
  const port = Promise.withResolvers<number>();
  const exited = runMain({
    argv: ['--data-dir', dataDir, '--port', '0'],
    localAppData: undefined,
    mainDir: SRC,
    modules: MODULES,
    build: { version: '0.0.0', revision: 'test' },
    trade: {
      transports: [],
    },
    http: async () => Promise.reject(new Error('no network in tests')),
    gameData: { dir: SRC, bundleUrl: new URL('./no-ee2-core.mjs', import.meta.url) },
    hubDir: 'ew-test-no-hub',
    io: {
      stdout: (text) => {
        const found = READY.exec(text)?.[1];
        if (found !== undefined) {
          port.resolve(Number(found));
        }
      },
      stderr: () => undefined,
    },
  });
  const died = exited.then((code): never => {
    throw new Error(`daemon exited ${String(code)} before ready`);
  });
  const bound = await Promise.race([port.promise, died]);
  died.catch(() => undefined);
  const headers = { 'x-apt-token': await readFile(join(dataDir, 'daemon-token'), 'ascii') };
  const answer = await loopbackFetch(bound, '/hub/screens', {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
    headers,
  });
  const { screens } = HubScreensAnswerSchema.parse(await answer.json());
  await loopbackFetch(bound, '/shutdown', {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
    method: 'POST',
    headers,
  });
  await exited;
  return screens;
};

describe('S31 screen registry', () => {
  it(
    'after the registry runs My market, Sales, Stash, Snapshots and Economy have no poe1 in noData, Item, Dust and Meta keep theirs, and Stash and Snapshots keep games poe1 only',
    async () => {
      const dataDir = await mkdtemp(join(tmpdir(), 'ew-s31-screens-'));
      try {
        const screens = await registeredScreens(dataDir);
        const of = (id: string) => {
          const screen = screens.find((s) => s.id === id);
          return [screen?.games, screen?.noData];
        };
        for (const id of ['my-market', 'sales', 'economy']) {
          expect(of(id), id).toEqual([['poe1', 'poe2'], {}]);
        }
        for (const id of ['stash', 'snapshots']) {
          expect(of(id), id).toEqual([['poe1'], {}]);
        }
        for (const id of ['item', 'dust']) {
          expect(of(id), id).toEqual([['poe1'], { poe1: 'this page is not built yet' }]);
        }
        expect(of('meta')).toEqual([
          ['poe1', 'poe2'],
          { poe1: 'this page is not built yet', poe2: 'this page is not built yet' },
        ]);
      } finally {
        await rm(dataDir, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});

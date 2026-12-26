// @layer e2e. S27 R20, AC11: the cookie import beside the composed daemon, over one temp data folder, a fake GGG and a fake DPAPI.
// eslint-disable-next-line no-restricted-imports -- the test writes and lists its own temp data folder
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseJson, StatusSchema } from '@exile-workbench/contracts';
import { createSessionStore } from '@exile-workbench/trade';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunOptions } from '../src/compose.ts';
import { runImportSession } from '../src/start/import-session.ts';
import { CONTACT, fakeDpapi, localDaemons, type LocalDaemon } from './local-daemon.ts';

// One in-process daemon start and stop over a fresh store, under gate load.
const TEST_TIMEOUT_MS = 40_000;
const FIRST = 'first0session0value';
const IMPORTED = 'imported0session0value';
const REPLACING = { value: IMPORTED, replace: true } as const;
// The route's value is of the cookie's form (32 hex, S16 R44); the import takes any R4 value.
const POSTED = 'feedc0de0123456789abcdef01234567';
const LEAGUE = 'Rise of the Abyssal';
const QUERY = '{"query":{"status":{"option":"securable"},"stats":[]},"sort":{"price":"asc"}}';

const fakeGgg = () => {
  const sent: { readonly search: boolean; readonly cookie: string | undefined }[] = [];
  const http: RunOptions['http'] = async (url, init) => {
    const search = url.includes('/search/');
    sent.push({ search, cookie: init.headers?.['Cookie'] });
    return Promise.resolve(
      new Response(search ? '{"id":"q1","result":[],"total":0}' : '{"result":[]}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { sent, http };
};

const search = async (daemon: LocalDaemon) =>
  daemon.ctx.peers.trade2?.search({
    league: LEAGUE,
    body: QUERY,
    priority: 'click',
    origin: 'test',
    signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
  });

const sessionShown = async (daemon: LocalDaemon): Promise<boolean | null> => {
  const parsed = parseJson((await daemon.call('GET', '/status')).text, StatusSchema, 'Status');
  return parsed.ok ? parsed.value.session : null;
};

describe('import beside the daemon', () => {
  const daemons = localDaemons();
  afterEach(daemons.clean);

  const importValue = async (
    dataDir: string,
    { value, replace }: { readonly value: string; readonly replace: boolean },
  ) => {
    const file = join(await daemons.folder(), 'cookie.txt');
    await writeFile(file, `${value}\r\n`);
    const out: string[] = [];
    const code = await runImportSession({
      file,
      replace,
      dataDir,
      dpapi: fakeDpapi,
      io: {
        stdout: (text) => {
          out.push(text);
        },
      },
    });
    return { code, out: out.join('') };
  };

  const storeOf = (dataDir: string) => createSessionStore({ dir: dataDir, dpapi: fakeDpapi() });

  it(
    'an import while the daemon runs makes the next search carry the new cookie and status session true, and an import beside a POST /trade/session save leaves one whole value',
    async () => {
      const ggg = fakeGgg();
      const dataDir = await daemons.folder({ trade: { contact: CONTACT } });
      expect((await storeOf(dataDir).save(FIRST)).ok).toBe(true);
      const daemon = await daemons.start({ dataDir, http: ggg.http });
      // The leagues read at start carries the cookie the daemon started with.
      await vi.waitFor(() => {
        expect(ggg.sent).toEqual([{ search: false, cookie: `POESESSID=${FIRST}` }]);
      });

      expect(await importValue(dataDir, REPLACING)).toEqual({ code: 0, out: '{"ok":true}\n' });
      expect(await search(daemon)).toMatchObject({ ok: true });
      expect(ggg.sent.slice(1)).toEqual([{ search: true, cookie: `POESESSID=${IMPORTED}` }]);
      expect(await sessionShown(daemon)).toBe(true);

      const [imported, posted] = await Promise.all([
        importValue(dataDir, REPLACING),
        daemon.call('POST', '/trade/session', { poesessid: POSTED }),
      ]);
      // Each writer's outcome is its own: a save that lost the race may refuse its verify, never tear the file.
      expect([0, 1]).toContain(imported.code);
      expect([200, 500]).toContain(posted.status);
      const left = await storeOf(dataDir).source();
      expect([IMPORTED, POSTED]).toContain(left.ok ? left.value : null);
      expect((await readdir(dataDir)).filter((name) => name.includes('.tmp'))).toEqual([]);
      expect(await daemon.stop()).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a first cookie imported beside a daemon that started with none shows in status session on the next read',
    async () => {
      const ggg = fakeGgg();
      const dataDir = await daemons.folder({ trade: { contact: CONTACT } });
      const daemon = await daemons.start({ dataDir, http: ggg.http });
      expect(await sessionShown(daemon)).toBe(false);

      expect((await importValue(dataDir, { value: IMPORTED, replace: false })).code).toBe(0);
      expect(await search(daemon)).toMatchObject({ ok: true });
      expect(await sessionShown(daemon)).toBe(true);
      expect(await daemon.stop()).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );
});

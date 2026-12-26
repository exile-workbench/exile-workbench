// @layer module. One patched APT server.ts bundle, real, over loopback on an ephemeral port, Electron and the uploads stubbed:
// S6 R13: its `/events` WebSocket takes the overlay's own page only, so a page elsewhere cannot send set-clipboard or
// update-host-config. S6 R51: a config save reaches the other pages and never comes back to the page that sent it (APT's
// real ConfigStore.ts, its folder in the tree). S6 R10 (patch apt/0015): its `/config` hands the renderer the
// overlay's own version and build revision (build-overlay.mjs's defines), never Electron's version, and the bundle keeps
// the revision in the form start-check.mjs reads.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request, Server } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJson } from '@exile-workbench/contracts';
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { WebSocket } from 'ws';
import { z } from 'zod';
import { embeddedRevision } from '../../build/start-check.mjs';
import { hostVersion, overlayRevision } from '../../src/main/overlay-build.ts';
import { bundleWith } from '../harness/bundle-ee2-module.ts';
import { applyPatches } from '../harness/patched-tree.ts';
import { loadScaledMs } from '@exile-workbench/config/testing';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const MAIN_IMPORT = '../../../../../apps/overlay/src/main/';
const OWN_MAIN = join(repo, 'apps', 'overlay', 'src', 'main');
// Values no fallback has, defined as build-overlay.mjs does: only the defines can show them.
const VERSION = '9.8.7';
const REVISION = `${'a'.repeat(40)}-dirty`;

// app.getVersion answers Electron's own version, as an unpackaged run does; the config store writes beside the fakes.
const FAKES = {
  'electron.cjs': `module.exports = { app: { getPath: () => __dirname, getVersion: () => '42.11.18' } };`,
  'file-uploads.cjs': 'module.exports = { addFileUploadRoutes() {} };',
  'empty.cjs': 'module.exports = {};',
} as const;

const HostStateSchema = z.looseObject({ version: z.string() });
const ConfigChangedSchema = z.looseObject({
  name: z.literal('MAIN->CLIENT::config-changed'),
  payload: z.looseObject({ contents: z.string() }),
});

/** The bundled http server, the part the test drives. */
type Listening = {
  readonly closeAllConnections: () => void;
  readonly close: (closed: () => void) => unknown;
};

/** The upgrade headers a browser page sends; `headers` adds or overrides. */
type Handshake = Readonly<Record<string, string>>;

/** Opens `/events` with the given headers: `opened` on a 101, `refused` when the server drops it. */
const upgrade = async (port: number, headers: Handshake): Promise<'opened' | 'refused'> =>
  new Promise((done) => {
    const req = request({
      host: '127.0.0.1',
      port,
      path: '/events',
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
        ...headers,
      },
    });
    req.on('upgrade', (_res, socket) => {
      socket.destroy();
      done('opened');
    });
    req.on('response', () => {
      done('refused');
    });
    req.on('error', () => {
      done('refused');
    });
    req.end();
  });

/** An open page of the overlay on `/events`, closed with the test, and the contents of each config-changed main sent it. */
const openPage = async (
  port: number,
): Promise<{ readonly socket: WebSocket; readonly got: string[] }> => {
  const own = `127.0.0.1:${String(port)}`;
  const socket = new WebSocket(`ws://${own}/events`, { headers: { origin: `http://${own}` } });
  onTestFinished(() => {
    socket.terminate();
  });
  const got: string[] = [];
  socket.on('message', (data: Buffer) => {
    const event = parseJson(data.toString('utf8'), ConfigChangedSchema, 'config-changed');
    if (event.ok) {
      got.push(event.value.payload.contents);
    }
  });
  await new Promise((done, fail) => {
    socket.once('open', done);
    socket.once('error', fail);
  });
  return { socket, got };
};

const getConfig = async (port: number): Promise<string> =>
  new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, path: '/config' }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (part: Buffer) => parts.push(part));
      res.on('end', () => {
        done(Buffer.concat(parts).toString('utf8'));
      });
      res.on('error', fail);
    });
    req.on('error', fail);
    req.end();
  });

describe('apt server.ts: 0005 events origin, 0015 host version', () => {
  let tree = '';
  let server: Listening;
  let port = 0;
  beforeAll(async () => {
    tree = await applyPatches('apt');
    const fakes = join(tree, '.ew-fakes');
    mkdirSync(fakes);
    for (const [name, text] of Object.entries(FAKES)) {
      writeFileSync(join(fakes, name), text);
    }
    const loaded = await bundleWith(tree, join('main', 'src', 'server.ts'), {
      aliases: {
        electron: join(fakes, 'electron.cjs'),
        './host-files/file-uploads': join(fakes, 'file-uploads.cjs'),
        '../../ipc/types': join(fakes, 'empty.cjs'),
        [`${MAIN_IMPORT}host-config`]: join(OWN_MAIN, 'host-config.ts'),
        [`${MAIN_IMPORT}ew-routes`]: join(OWN_MAIN, 'ew-routes.ts'),
        [`${MAIN_IMPORT}page-port`]: join(OWN_MAIN, 'page-port.ts'),
        [`${MAIN_IMPORT}overlay-build`]: join(OWN_MAIN, 'overlay-build.ts'),
      },
      defines: {
        EW_OVERLAY_VERSION: JSON.stringify(VERSION),
        EW_OVERLAY_BUILD: JSON.stringify({ revision: REVISION }),
      },
    });
    const bundled = loaded['server'];
    const start = loaded['startServer'];
    if (!(bundled instanceof Server) || typeof start !== 'function') {
      throw new Error('the patched server.ts exports no http server and startServer');
    }
    server = bundled;
    // startServer adds /config and listens on 127.0.0.1, port 0 (no dev server URL, no --listen).
    const started: unknown = await Reflect.apply(start, undefined, [
      { info: { state: 'initial' } },
      { history: [] },
    ]);
    port = z.number().parse(started);
  }, loadScaledMs(120_000));
  afterAll(async () => {
    await new Promise<void>((done) => {
      server.closeAllConnections();
      server.close(() => {
        done();
      });
    });
    rmSync(tree, { recursive: true, force: true });
  });

  it("the overlay's own page connects to /events", async () => {
    const own = `127.0.0.1:${String(port)}`;

    await expect(
      upgrade(port, { host: own, origin: `http://${own}`, 'sec-fetch-site': 'same-origin' }),
    ).resolves.toBe('opened');
  });

  it('a page elsewhere is refused, with or without an Origin, and so is a rebound host name', async () => {
    const own = `127.0.0.1:${String(port)}`;

    const results = await Promise.all([
      upgrade(port, { host: own, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }),
      upgrade(port, { host: own, 'sec-fetch-site': 'cross-site' }),
      upgrade(port, {
        host: `evil.example:${String(port)}`,
        origin: `http://evil.example:${String(port)}`,
      }),
    ]);

    expect(results).toEqual(['refused', 'refused', 'refused']);
  });

  it('a config save reaches the other page and never comes back to the page that sent it', async () => {
    const [saver, other] = await Promise.all([openPage(port), openPage(port)]);
    const save = (page: WebSocket, contents: string): void => {
      const payload = { contents, isTemporary: false };
      page.send(JSON.stringify({ name: 'CLIENT->MAIN::save-config', payload }));
    };

    save(saver.socket, '"first"');
    await vi.waitFor(() => {
      expect(other.got).toEqual(['"first"']);
    });
    // An echo of the first save would reach its sender before the other page's save does.
    save(other.socket, '"second"');
    await vi.waitFor(() => {
      expect(saver.got).toContain('"second"');
    });

    expect(saver.got).toEqual(['"second"']);
  });

  it("/config answers the overlay's defined version and build revision, never Electron's version", async () => {
    const state = parseJson(await getConfig(port), HostStateSchema, 'HostState');

    expect(state).toMatchObject({
      ok: true,
      value: { version: `${VERSION} (${REVISION}), update check off` },
    });
  });

  it('the bundle keeps the build object whole: start-check.mjs reads the defined revision from it', () => {
    const text = readFileSync(join(tree, '.ew-bundle', 'server.cjs'), 'utf8');

    expect(embeddedRevision(text)).toBe(REVISION);
  });

  it('the import resolves, from the built copy at .build/vendor/apt/main/src, to overlay-build.ts', () => {
    const source = readFileSync(join(tree, 'main', 'src', 'server.ts'), 'utf8');
    const from = /import \{ hostVersion \} from '([^']+)'/u.exec(source)?.[1] ?? '';
    expect(from).toBe(`${MAIN_IMPORT}overlay-build`);
    const target = resolve(repo, '.build', 'vendor', 'apt', 'main', 'src', `${from}.ts`);
    expect(target).toBe(join(OWN_MAIN, 'overlay-build.ts'));
    expect(existsSync(target)).toBe(true);
  });

  it('unbundled, without the defines, the build is 0.0.0 from source, as the daemon names a source run', () => {
    expect([hostVersion(), overlayRevision()]).toEqual([
      '0.0.0 (source), update check off',
      'source',
    ]);
  });
});

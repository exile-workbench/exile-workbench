// @layer module. S48 R14, D-S48-6: the daemon client's plugin hop adds the token from the token file, hands the answer back as bytes with no token in it, and sends nothing for a path outside the plugin routes; the real client against a loopback fake daemon.

import { afterEach, describe, expect, it } from 'vitest';
import {
  startFakeDaemon,
  type FakeDaemon,
  type FakeHandler,
  type FakeRequest,
} from '../../../test/fake-daemon.ts';
import { createDaemonClient } from './client.ts';

const PANEL = 'export default (element) => { element.append("acme"); };\n';

const FILE_ROUTE = 'GET /v1/plugins/acme/overlay/*';
const SAVE_ROUTE = 'POST /v1/plugins/acme/save';

describe('daemon client plugin hop', () => {
  const fakes: FakeDaemon[] = [];
  afterEach(async () => {
    await Promise.all(fakes.splice(0).map(async (fake) => fake.close()));
  });

  const clientOf = async () => {
    const seen: FakeRequest[] = [];
    const file: FakeHandler = (request) => {
      seen.push(request);
      return { status: 200, body: PANEL, headers: { 'content-type': 'text/javascript' } };
    };
    const save: FakeHandler = (request) => {
      seen.push(request);
      return { status: 201, body: '{"saved":true}' };
    };
    const fake = await startFakeDaemon({ [FILE_ROUTE]: file, [SAVE_ROUTE]: save });
    fakes.push(fake);
    // The token file's text, as the cache reads it (X42); no disk in this test.
    const client = createDaemonClient({
      dataDir: 'C:\\no-disk',
      port: fake.port,
      log: () => undefined,
      readText: () => ({ ok: true, value: fake.token }),
    });
    return { client, fake, seen };
  };

  it('adds the token on a plugin hop and answers the bytes without it', async () => {
    const { client, fake, seen } = await clientOf();
    const gone = new AbortController().signal;

    const file = await client.plugin({
      method: 'GET',
      path: '/v1/plugins/acme/overlay/aaaaaaaaaaaa/panel.js',
      body: null,
      gone,
    });
    const save = await client.plugin({
      method: 'POST',
      path: '/v1/plugins/acme/save',
      body: '{"x":1}',
      gone,
    });

    expect(seen.map((r) => [r.method, r.path, r.headers['x-apt-token'], r.body])).toEqual([
      ['GET', '/v1/plugins/acme/overlay/aaaaaaaaaaaa/panel.js', fake.token, ''],
      ['POST', '/v1/plugins/acme/save', fake.token, '{"x":1}'],
    ]);
    expect(file.kind === 'answer' ? [file.status, file.contentType] : file).toEqual([
      200,
      'text/javascript',
    ]);
    expect(file.kind === 'answer' ? new TextDecoder().decode(file.bytes) : null).toBe(PANEL);
    expect(save.kind === 'answer' ? save.status : save).toBe(201);
    expect(JSON.stringify({ file, save })).not.toContain(fake.token);
  });

  it('sends nothing for a path outside the plugin routes', async () => {
    const { client, seen } = await clientOf();

    const refused = await Promise.all(
      ['/status', '/settings', '/v1/pluginsx/acme', '/trade2/fetch/x'].map(async (path) =>
        client.plugin({ method: 'GET', path, body: null, gone: new AbortController().signal }),
      ),
    );

    expect(refused.map((r) => r.kind)).toEqual([
      'unreachable',
      'unreachable',
      'unreachable',
      'unreachable',
    ]);
    expect(seen).toEqual([]);
  });
});

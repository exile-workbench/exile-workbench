// @layer module. S40 R2, R5, R23, R24, R27, AC32, AC33, AC35, AC36: the pob module over a fake Pob: both faces give one text, the guards, the body's limit, a module that is off, a command that throws, two runs at once, a caller that leaves, the stop and the state of its own route.
import {
  MAX_POB_RUN_REQUEST_BYTES,
  PobCommandsAnswerSchema,
  PobRunAnswerSchema,
} from '@exile-workbench/contracts/pob';
import { parseJson } from '@exile-workbench/contracts';
import { EXTENSION_ID } from '@exile-workbench/contracts/browser-ext';
import { bench, twoSetsWorld } from '@exile-workbench/pob/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { commands, EVENT_STREAM, NOW, pobRigs, toolCall } from './pob.testkit.ts';

const DOORS = [
  ['GET', '/pob/commands', undefined],
  ['GET', '/pob/status', undefined],
  ['POST', '/pob/run', '{"command":"load","args":{"file":"x"}}'],
  ['POST', '/pob/mcp', '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'],
] as const;

describe('S48 R30: the peer loadedBuild', () => {
  const { start, stopAll } = pobRigs();
  afterEach(stopAll);

  it('answers the kept build while the module runs and while it is off', async () => {
    const build = { class: 'Lich', mainSkill: 'Essence Drain', level: 91, loadedAtMs: 7 };
    const meta = { 'loaded_build:poe2': JSON.stringify(build) };
    const rigs = [await start({ meta }), await start({ meta, off: 'no checkout' })];

    expect(rigs.map(({ off }) => off)).toEqual([[], ['no checkout']]);
    for (const { provides } of rigs) {
      expect(provides?.loadedBuild?.('poe2')).toEqual(build);
      expect(provides?.loadedBuild?.('poe1')).toBeNull();
    }
  });
});

describe('both faces', () => {
  const { start, stopAll } = pobRigs();
  afterEach(stopAll);

  it('the run route and the MCP tool give one text', async () => {
    const rig = await start();
    const args = { file: 'C:\\builds\\a.xml' };
    const run = await rig.run('load', args);
    const tool = await toolCall(rig, 'pob_load', args);

    expect(run).toEqual({
      status: 200,
      body: { ok: true, text: 'Loaded {"file":"C:\\\\builds\\\\a.xml"}', data: { id: 'b1' } },
    });
    expect(tool).toEqual({ content: [{ text: 'Loaded {"file":"C:\\\\builds\\\\a.xml"}' }] });
  });

  it('refuse wrong arguments with one message, and no argument reaches the log', async () => {
    const rig = await start();
    const args = { file: 'C:\\private\\a.xml', more: true };

    expect((await rig.run('load', args)).body).toEqual({
      ok: false,
      code: 'bad-arguments',
      message: 'The arguments of load are wrong.',
      hint: 'file',
    });
    expect(await toolCall(rig, 'pob_load', args)).toMatchObject({
      isError: true,
      content: [{ text: 'bad-arguments: The arguments of load are wrong.\nhint: file' }],
    });
    expect(rig.logged.join('')).toContain('"outcome":"bad-arguments"');
    expect(rig.logged.join('')).not.toContain('private');
  });

  it('show every command of the list with its purpose and the schema of its arguments (AC35)', async () => {
    const rig = await start();
    const answer = await rig.call('GET', '/pob/commands');
    const listed = parseJson(answer.body, PobCommandsAnswerSchema, 'PobCommandsAnswer');

    expect(listed.ok && listed.value.commands.map(({ name }) => name)).toEqual([
      'load',
      'check-config',
      'break',
    ]);
    expect(listed.ok && listed.value.commands[0]).toEqual({
      name: 'load',
      purpose: 'Loads a build from a file.',
      args: commands()[0]?.args,
    });
  });

  it('answer two runs at once, each with its own answer', async () => {
    const rig = await start();
    const first = rig.run('check-config', { build_id: 'b1' });
    const second = toolCall(rig, 'pob_check-config', { build_id: 'b2' });
    await vi.waitFor(() => {
      expect(rig.held).toHaveLength(2);
    });
    rig.held[1]?.answer({ ok: true, text: 'second', data: null });
    rig.held[0]?.answer({ ok: true, text: 'first', data: null });

    expect(await first).toMatchObject({ body: { text: 'first' } });
    expect(await second).toMatchObject({ content: [{ text: 'second' }] });
  });
});

const LIFE = [{ kind: 'config', option: 'conditionEnemyShocked', value: true }] as const;

describe('try and rank', () => {
  const { start, stopAll } = pobRigs();
  afterEach(stopAll);

  it('give one text by the run route and by MCP', async () => {
    const t = bench({
      world: {
        ...twoSetsWorld(),
        moved: ({ config }) =>
          config.input.get('conditionEnemyShocked') === true ? { CombinedDPS: 1500 } : {},
      },
    });
    const id = await t.load();
    const rig = await start({ real: t.pob });
    const asked = [
      ['try', { build_id: id, changes: LIFE }],
      ['rank', { build_id: id, candidates: [{ name: 'shocked', changes: LIFE }] }],
      ['try', { build_id: id, changes: [{ kind: 'passive', add: 'Heavy Bufer' }] }],
      ['rank', { build_id: id }],
    ] as const;
    const said: string[] = [];
    for (const [command, args] of asked) {
      const { body } = await rig.run(command, args);
      const answer = PobRunAnswerSchema.parse(body);
      const text = answer.ok
        ? answer.text
        : `${answer.code}: ${answer.message}\nhint: ${answer.hint ?? 'none'}`;
      const tool = await toolCall(rig, `pob_${command}`, args);
      expect(tool.content[0]?.text).toBe(text);
      expect(tool.isError === true).toBe(!answer.ok);
      said.push(text.split('\n')[0] ?? '');
    }

    expect(said).toEqual([
      expect.stringMatching(/^This change breaks nothing.* from 1,217 to 1,500/u),
      expect.stringMatching(/^The best that breaks nothing: shocked, score \+23\.\d+%/u),
      expect.stringMatching(/^unknown-passive: /u),
      expect.stringMatching(/^bad-arguments: /u),
    ]);
  });
});

describe('the status in a run', () => {
  const { start, stopAll } = pobRigs();
  afterEach(stopAll);

  it('shows the cap, what set it, the engines and the runs', async () => {
    const t = bench({
      before: async (request, signal) =>
        request.op === 'try' && request.changes.length > 0
          ? new Promise((_, reject) => {
              signal.addEventListener('abort', () => {
                reject(new Error('the run was ended'));
              });
            })
          : null,
    });
    const id = await t.load();
    const rig = await start({ real: t.pob });
    const asked = await rig.run('rank', {
      build_id: id,
      candidates: [{ changes: LIFE }],
      wait_s: 0,
    });
    const said = PobRunAnswerSchema.parse(asked.body);
    await vi.waitFor(async () => {
      expect((await rig.call('GET', '/pob/status')).json()).toMatchObject({
        engines: { poe1: 0, poe2: 1 },
        cap: { engines: 2, setBy: 'game' },
        runs: [{ runId: 'r1', command: 'rank', state: 'running', done: 0, left: 1 }],
        brokenItems: [],
      });
    });

    expect(said.ok && said.text).toMatch(/^NOT FINISHED: .*`run` with `run_id` r1/u);
    await rig.stop();
  });
});

describe('the guards', () => {
  const { start, stopAll } = pobRigs();
  afterEach(stopAll);

  it('an Origin or no token is refused on all four routes', async () => {
    const rig = await start();
    const origins = [
      `http://127.0.0.1:${String(rig.port())}`,
      `http://localhost:${String(rig.port())}`,
      `chrome-extension://${EXTENSION_ID}`,
      'https://example.com',
      'null',
    ];
    for (const [method, url, payload] of DOORS) {
      const body = payload === undefined ? {} : { payload };
      expect((await rig.call(method, url, { ...body, headers: EVENT_STREAM })).statusCode).toBe(
        200,
      );
      for (const origin of origins) {
        const refused = await rig.call(method, url, { ...body, headers: { origin } });
        expect([url, origin, refused.statusCode, refused.body]).toEqual([
          url,
          origin,
          403,
          '{"ok":false,"error":"Origin not allowed"}',
        ]);
      }
      const noToken = await rig.call(method, url, { ...body, headers: { 'x-apt-token': '' } });
      expect([url, noToken.statusCode]).toEqual([url, 401]);
    }
  });

  it('an Origin is refused before the body is read: a broken one is never parsed', async () => {
    const rig = await start();
    for (const url of ['/pob/run', '/pob/mcp']) {
      const asked = { payload: '{"command":' };

      expect((await rig.call('POST', url, asked)).statusCode).toBe(400);
      expect(
        (await rig.call('POST', url, { ...asked, headers: { origin: 'null' } })).statusCode,
      ).toBe(403);
    }
  });

  it('GET and DELETE of the MCP door answer 405: there is no session', async () => {
    const rig = await start();

    expect((await rig.call('GET', '/pob/mcp', { headers: EVENT_STREAM })).statusCode).toBe(405);
    expect((await rig.call('DELETE', '/pob/mcp')).statusCode).toBe(405);
  });
});

describe('the body of a run', () => {
  const { start, stopAll } = pobRigs();
  afterEach(stopAll);

  const bodyOf = (bytes: number): string => {
    const frame = '{"command":"load","args":{"file":""}}';
    return frame.replace('""', `"${'x'.repeat(bytes - frame.length)}"`);
  };

  it('is taken up to 12 MB and refused above, while the other routes keep their 1 MB', async () => {
    const rig = await start();
    const whole = bodyOf(MAX_POB_RUN_REQUEST_BYTES);
    const taken = await rig.call('POST', '/pob/run', { payload: whole });
    const over = await rig.call('POST', '/pob/run', { payload: `${whole} ` });

    // The kit's `load` takes 300 characters: the command itself refused, so the body reached it.
    expect(taken.json()).toMatchObject({ ok: false, code: 'bad-arguments' });
    expect([over.statusCode, over.json()]).toEqual([
      413,
      { code: 'payload_too_large', message: 'the request body is too large' },
    ]);
    for (const url of ['/pob/mcp', '/other']) {
      const other = await rig.call('POST', url, { payload: bodyOf(1_048_577) });
      expect([url, other.statusCode]).toEqual([url, 413]);
    }
  });
});

describe('no PoB folder', () => {
  const { start, stopAll } = pobRigs();
  afterEach(stopAll);

  it('the module is off with its reason and says so', async () => {
    const reason = 'this copy has no Path of Building: pob-place.json is missing';
    const rig = await start({ off: reason });

    expect(rig.off).toEqual([reason]);
    expect((await rig.call('GET', '/pob/status')).json()).toEqual({
      ok: false,
      code: 'off',
      message: reason,
    });
    for (const { name } of commands()) {
      expect(await rig.run(name)).toEqual({
        status: 200,
        body: { ok: false, code: 'off', message: reason },
      });
    }
    expect(await toolCall(rig, 'pob_load', {})).toMatchObject({
      isError: true,
      content: [{ text: `off: ${reason}` }],
    });
    // `ew-pob` reads the list first: with none it would call every command unknown.
    expect((await rig.call('GET', '/pob/commands')).json()).toMatchObject({
      commands: [{ name: 'load' }, { name: 'check-config' }, { name: 'break' }],
    });
  });

  it('is off by its switch too, with no Path of Building asked for', async () => {
    const rig = await start({ settings: { enabled: false } });

    expect(rig.off).toEqual(['switched off in Configure']);
    expect((await rig.run('load')).body).toMatchObject({ code: 'off' });
  });
});

describe('a run that goes wrong', () => {
  const { start, stopAll } = pobRigs();
  afterEach(stopAll);

  it('a command that throws says what to do, its cause is in the log alone, the next one is answered', async () => {
    const rig = await start();
    const broken = await rig.run('break');

    expect(broken).toMatchObject({ status: 500, body: { code: 'internal_error' } });
    expect(JSON.stringify(broken.body)).toMatch(/Run it again.*pob\.run-failed.*names the cause/u);
    expect(JSON.stringify(broken.body)).not.toContain('secret');
    expect(rig.logged.join('')).toMatch(/"command":"break".*"msg":"pob.run-failed"/u);
    expect(rig.logged.join('')).toContain('a bug in');
    expect(await rig.run('load', { file: 'a' })).toMatchObject({ status: 200 });
  });

  it('a caller that leaves aborts its run, which is no fault', async () => {
    const rig = await start({ listen: true });
    const caller = new AbortController();
    const asked = rig.overSocket(
      '/pob/run',
      '{"command":"check-config","args":{"build_id":"b1"}}',
      caller.signal,
    );
    const left = expect(asked).rejects.toThrow();
    await vi.waitFor(() => {
      expect(rig.held).toHaveLength(1);
    });
    caller.abort();
    await left;

    await vi.waitFor(() => {
      expect(rig.logged.join('')).toContain('"outcome":"caller-left"');
    });
    expect(rig.held[0]?.signal.aborted).toBe(true);
    expect(rig.logged.join('')).not.toContain('pob.run-failed');
  });

  it("the daemon's stop ends the engines and answers the run in the middle `off` (R5)", async () => {
    const rig = await start();
    const run = rig.run('check-config', { build_id: 'b1' });
    await vi.waitFor(() => {
      expect(rig.held).toHaveLength(1);
    });
    await rig.stop();

    expect(rig.seen.stopped).toBe(1);
    expect((await run).body).toMatchObject({ ok: false, code: 'off' });
  });
});

describe('GET /pob/status', () => {
  const { start, stopAll } = pobRigs();
  afterEach(stopAll);

  it('shows no count before the builds folder is read, then an engine that starts, the builds, the commits and the last death on the wall clock (R27)', async () => {
    const rig = await start();
    const state = async (): Promise<unknown> => (await rig.call('GET', '/pob/status')).json();
    const still = {
      builds: 2,
      brokenFiles: ['b0123456789ab.json', String.raw`lines\l0123456789ab.json`],
      ...{ lines: 3, saves: 1, copies: { files: 1, bytes: 2048 } },
      brokenItems: ['i0123456789ab.txt'],
      runs: [],
      commits: { poe1: 'a'.repeat(40), poe2: 'b'.repeat(40) },
    } as const;

    const idle = { ...still, engines: { poe1: 0, poe2: 0 }, lastDeath: null } as const;

    const before = await state();
    expect(before).toEqual({
      ...{ builds: null, brokenFiles: null, runs: [], commits: still.commits },
      ...{ engines: { poe1: 0, poe2: 0 }, lastDeath: null },
    });
    await rig.run('load', { file: 'a' });
    expect(await state()).toEqual(idle);
    await rig.time.advance(90_000);
    rig.engineAlive(1, 30_000);
    expect(await state()).toEqual({
      ...still,
      engines: { poe1: 0, poe2: 1 },
      lastDeath: { atMs: NOW - 60_000, game: 'poe2', reason: 'the process ended by itself' },
    });
  });
});

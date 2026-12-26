// @layer module. S40 R24, AC50: the MCP door as the SDK's own client sees it in both protocol eras: the handshake, the tools of the command list, a run, a refusal, a caller that leaves, the daemon's stop, and how a validator takes a path argument.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/server/validators/ajv';
import { LOOPBACK_TIMEOUT_MS } from '@exile-workbench/config/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { commands, pobRigs, TOKEN, type PobRig } from './pob.testkit.ts';

/** How the client shakes hands: the 2025 `initialize`, or the 2026-07-28 revision asked for first. */
const ERAS = ['legacy', 'auto'] as const;

describe('an SDK client', () => {
  const { start, stopAll } = pobRigs();
  const clients: Client[] = [];
  afterEach(async () => {
    await Promise.all(clients.splice(0).map(async (client) => client.close()));
    await stopAll();
  });

  const connect = async (rig: PobRig, mode: (typeof ERAS)[number]): Promise<Client> => {
    const client = new Client(
      { name: 'ew-test', version: '1.0.0' },
      { versionNegotiation: { mode } },
    );
    clients.push(client);
    const door = new URL(`http://127.0.0.1:${String(rig.port())}/pob/mcp`);
    await client.connect(
      new StreamableHTTPClientTransport(door, {
        requestInit: { headers: { 'x-apt-token': TOKEN } },
      }),
    );
    return client;
  };

  it('shakes hands, lists the tools of the command list and runs one', async () => {
    const rig = await start({ listen: true });
    const revisions: (string | undefined)[] = [];
    for (const mode of ERAS) {
      const client = await connect(rig, mode);
      revisions.push(client.getNegotiatedProtocolVersion());
      const { tools } = await client.listTools();

      expect(client.getServerVersion()?.name).toBe('exile-workbench-pob');
      expect(
        tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
      ).toEqual(
        commands().map(({ name, purpose, args }) => ({
          name: `pob_${name}`,
          description: purpose,
          inputSchema: args,
        })),
      );
      expect(
        await client.callTool({ name: 'pob_load', arguments: { file: 'C:\\b\\ö.xml' } }),
      ).toMatchObject({ content: [{ type: 'text', text: 'Loaded {"file":"C:\\\\b\\\\ö.xml"}' }] });
    }
    expect(revisions).toEqual(['2025-11-25', '2026-07-28']);
  });

  it.each(ERAS)('reads a refusal and a fault as a tool error, era %s', async (mode) => {
    const client = await connect(await start({ listen: true }), mode);

    expect(await client.callTool({ name: 'pob_load', arguments: { path: 1 } })).toMatchObject({
      isError: true,
      content: [
        { type: 'text', text: 'bad-arguments: The arguments of load are wrong.\nhint: file' },
      ],
    });
    const fault = await client.callTool({ name: 'pob_break', arguments: {} });
    expect(fault.isError).toBe(true);
    expect(JSON.stringify(fault.content)).toMatch(/internal_error: .*Run it again/u);
    // The daemon lives: the next call is answered.
    expect((await client.listTools()).tools).toHaveLength(commands().length);
  });

  it.each(ERAS)('that leaves in the middle of a run aborts it, era %s', async (mode) => {
    const rig = await start({ listen: true });
    const client = await connect(rig, mode);
    const leave = new AbortController();
    const run = client.callTool(
      { name: 'pob_check-config', arguments: { build_id: 'b1' } },
      { signal: leave.signal, timeout: LOOPBACK_TIMEOUT_MS },
    );
    const left = expect(run).rejects.toThrow();
    await vi.waitFor(() => {
      expect(rig.held).toHaveLength(1);
    });
    leave.abort(new Error('enough'));
    await left;
    await client.close();

    await vi.waitFor(() => {
      expect(rig.held[0]?.signal.aborted).toBe(true);
      expect(rig.logged.join('')).toContain('caller-left');
    });
  });

  it.each(ERAS)(
    'in the middle of a run reads `off` when the daemon stops, era %s',
    async (mode) => {
      const rig = await start({ listen: true });
      const client = await connect(rig, mode);
      const run = client.callTool({ name: 'pob_check-config', arguments: { build_id: 'b1' } });
      await vi.waitFor(() => {
        expect(rig.held).toHaveLength(1);
      });
      await rig.stop();

      expect(await run).toMatchObject({
        isError: true,
        content: [{ type: 'text', text: 'off: the daemon is stopping' }],
      });
    },
  );

  it("the SDK's own validator takes the unknown format `path` of an argument and still checks the rest", async () => {
    const client = await connect(await start({ listen: true }), 'legacy');
    const shown = (await client.listTools()).tools[0]?.inputSchema ?? {};
    const check = new AjvJsonSchemaValidator().getValidator(shown);

    expect(shown).toMatchObject({ properties: { file: { format: 'path' } } });
    expect(check({ file: 'C:\\b\\a.xml' }).valid).toBe(true);
    expect(check({ file: 1 }).valid).toBe(false);
  });
});

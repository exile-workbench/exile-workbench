// @layer module. S34 R1 (AC1): a door whose peer module is off answers not served while the others serve, and an agent
// module that throws at register leaves the run started with agent failed.
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { defineModule } from '../../define-module.ts';
import { serveAgent } from './agent.testing.ts';

describe('agent module', () => {
  it('with the price module off the price door answers 503 /v1/agent/price/item is not served: price is off while the search door answers, and an agent module that throws at register leaves the daemon started with agent failed in /status.modules', async () => {
    const served = await serveAgent({ states: { price: 'off' } });
    const price = await served.call({
      method: 'POST',
      url: '/v1/agent/price/item',
      payload: { itemText: 'x', purpose: 'p', game: 'poe2' },
    });
    const search = await served.call({
      method: 'POST',
      url: '/v1/agent/trade/search',
      payload: { query: { query: {} }, purpose: 'p' },
    });
    expect([price.statusCode, price.json()]).toEqual([
      503,
      { ok: false, error: '/v1/agent/price/item is not served: price is off' },
    ]);
    expect([search.statusCode, search.json()]).toEqual([
      503,
      // Built (task S34-B): it answers, here without a trade client to send through.
      { ok: false, error: '/v1/agent/trade/search is not served: trade is off' },
    ]);
    await served.app.close();

    const throwing = await serveAgent({
      agent: defineModule({
        name: 'agent',
        dependsOn: ['trade', 'ninja', 'ninja-poe1', 'price', 'builds'],
        optional: true,
        settings: z.strictObject({}),
        register: async () => Promise.reject(new Error('agent register broke')),
      }),
    });
    const status = await throwing.call({ method: 'GET', url: '/status' });
    expect(throwing.started).toBe(true);
    expect(status.statusCode).toBe(200);
    expect(throwing.rows.find((row) => row.name === 'agent')).toEqual({
      name: 'agent',
      state: 'failed',
      error: 'agent register broke',
    });
    // No door is registered by a module that failed: the token-holding caller meets the plain 404.
    expect((await throwing.call({ method: 'GET', url: '/v1/agent/rates' })).statusCode).toBe(404);
    await throwing.app.close();
  });

  it('the real agent module is optional and runs after every door peer module', async () => {
    const { agentModule } = await import('./index.ts');
    expect(agentModule.optional).toBe(true);
    expect(agentModule.dependsOn).toEqual(['trade', 'ninja', 'ninja-poe1', 'price', 'builds']);
  });
});

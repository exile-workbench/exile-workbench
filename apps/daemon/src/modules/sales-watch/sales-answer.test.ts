// @layer module (Fastify's ready touches timers). S15b AC2, R1: sales-answer.ts keeps the query and cursor and no answer schema, and GET /sales answers through the contracts SalesAnswerSchema.
import { ID_MAX_LENGTH, ListingIdSchema, SalesAnswerSchema } from '@exile-workbench/contracts';
import { fastify, type RouteOptions } from 'fastify';
import { describe, expect, it } from 'vitest';
import { useZodProvider } from '../../http/zod-provider.ts';
import { registerSalesRoute } from './routes-sales.ts';
import * as salesAnswer from './sales-answer.ts';

describe('sales answer', () => {
  it("the module exports SalesQuerySchema and no answer schema, and the route's 200 response schema is the contracts SalesAnswerSchema", async () => {
    const names = Object.keys(salesAnswer);
    expect(names).toContain('SalesQuerySchema');
    expect(names.filter((name) => /Answer|Row/.test(name))).toEqual([]);

    const app = useZodProvider(fastify());
    const routes: RouteOptions[] = [];
    app.addHook('onRoute', (route) => {
      routes.push(route);
    });
    await registerSalesRoute(app, {
      store: { salesPage: () => ({ ok: true, value: { rows: [], stamped: new Set() } }) },
      shopWatch: () => undefined,
    });
    await app.ready();
    const sales = routes.find((route) => route.url === '/sales');
    const response: unknown = sales?.schema?.response;
    expect(response).toBeDefined();
    expect(
      typeof response === 'object' && response !== null && '200' in response ? response[200] : null,
    ).toBe(SalesAnswerSchema);
    await app.close();
  });

  it('the cursor bound is derived from what cursorOf reads (TS-MOD-26): the longest cursor it reads passes the query, one more soldAt digit or id character is refused by both', () => {
    const id = 'a'.repeat(ID_MAX_LENGTH.listingId);
    const soldAt = '9'.repeat(salesAnswer.SOLD_AT_MAX_DIGITS);
    const longest = `${soldAt}:${id}`;
    expect(ListingIdSchema.safeParse(id).success).toBe(true);
    expect(ListingIdSchema.safeParse(`${id}a`).success).toBe(false);
    const query = (before: string) =>
      salesAnswer.SalesQuerySchema.safeParse({ league: 'Standard', before }).success;
    const read = (before: string) => salesAnswer.cursorOf(before) !== null;
    for (const over of [`${soldAt}9:${id}`, `${longest}a`]) {
      expect([read(over), query(over)]).toEqual([false, false]);
    }
    expect([read(longest), query(longest)]).toEqual([true, true]);
  });
});

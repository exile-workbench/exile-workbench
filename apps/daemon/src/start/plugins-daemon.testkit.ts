// The composed-daemon plugin tests' shared parts (S48): a GET route of a plugin, the spy importer, /status read strict and the enabled section.
import type { JsonObject, Status } from '@exile-workbench/contracts';
import { parseJson, StatusSchema } from '@exile-workbench/contracts';
import type { RouteOptions } from 'fastify';
import { vi } from 'vitest';
import { z } from 'zod';
import type { LocalDaemon } from '../../test/local-daemon.ts';

// In-process daemon starts and stops over fresh stores, under gate load.
export const TEST_TIMEOUT_MS = 40_000;
export const NO_HTTP = async (): Promise<Response> =>
  Promise.reject(new Error('no network in tests'));

/** A plugin's GET route with empty params and query and one answer schema. */
export const getRoute = (
  url: string,
  answer: () => JsonObject,
  schema: z.ZodType,
): RouteOptions => ({
  method: 'GET',
  url,
  schema: {
    params: z.strictObject({}),
    querystring: z.strictObject({}),
    response: { 200: schema },
  },
  handler: async () => Promise.resolve(answer()),
});

/** The spy importer: each plugin folder's entry answers the definition its folder keys, a missing key throws. */
export const importerOf = (plugins: Readonly<Record<string, unknown>>) =>
  vi.fn(async (url: string) => {
    const folder = decodeURIComponent(url.split('/').at(-2) ?? '');
    const definition = plugins[folder];
    return definition === undefined
      ? Promise.reject(new Error('no such entry'))
      : Promise.resolve({ default: definition });
  });

export const statusOf = async (daemon: LocalDaemon): Promise<Status> => {
  const { text } = await daemon.call('GET', '/status');
  const parsed = parseJson(text, StatusSchema, 'Status');
  if (!parsed.ok) {
    throw new Error('GET /status is not the strict shape');
  }
  return parsed.value;
};

export const enabledFor = (names: readonly string[]) => ({
  plugins: { enabled: Object.fromEntries(names.map((name) => [name, { version: '1.0.0' }])) },
});

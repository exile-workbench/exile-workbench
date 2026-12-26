// A plugin's overlay files (S48 D-S48-6, R14): GET /v1/plugin-panels lists the ready plugins' panels with each file's hash,
// GET /v1/plugins/<name>/overlay/<hash>/<file> serves only a file the manifest's `overlay` names, of a ready plugin.
// Both behind the token; overlay main fetches them and checks the hash (it alone holds the token, S6 X33).
import { createHash } from 'node:crypto';
import { extname, join } from 'node:path';
import { ApiErrorSchema, type ApiError } from '@exile-workbench/contracts';
import {
  PANEL_HASH,
  PANEL_HASH_LENGTH,
  PLUGIN_NAME,
  PluginPanelsAnswerSchema,
  type PluginManifest,
  type PluginPanel,
  type PluginState,
} from '@exile-workbench/contracts/plugins';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createFsAdapter, type FsAdapter } from '../adapters/fs.ts';
import { GUARD_REPLIES } from '../http/guards.ts';
import { attempt } from './attempt.ts';
import { assetTypeOf } from './hub-build.ts';

/** D-S48-6: the first 12 hex of a file's SHA-256 name it in a URL. */
export const PLUGIN_PANELS_URL = '/v1/plugin-panels';

// The Hub's asset types plus JSON; any other extension is plain bytes.
const fileTypeOf = (ext: string): string =>
  (ext === '.json' ? 'application/json; charset=utf-8' : assetTypeOf(ext)) ??
  'application/octet-stream';

/** What the routes read of a found plugin: `PluginEntry` meets it. */
export type OverlaySource = {
  readonly name: string;
  readonly found: { readonly dir: string; readonly manifest: PluginManifest | null };
  readonly row: { readonly state: () => PluginState };
};

type Log = { readonly warn: (fields: Readonly<Record<string, unknown>>, line: string) => void };

export type OverlayFilesDeps = {
  readonly entries: readonly OverlaySource[];
  readonly log: Log;
  /** Absent = the real file system. */
  readonly fs?: Pick<FsAdapter, 'readBytes'>;
};

export const hashOf = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex').slice(0, PANEL_HASH_LENGTH);

const FileParamsSchema = z.strictObject({
  name: z.string().max(32).regex(PLUGIN_NAME),
  hash: z.string().max(PANEL_HASH_LENGTH).regex(PANEL_HASH),
  '*': z.string().min(1).max(200),
});

/** A manifest path as a URL writes it: `/` between folders. */
const urlPathOf = (path: string): string => path.replaceAll('\\', '/');

/** The overlay files a ready plugin with a panel may serve, by URL path; empty for any other plugin. */
const servedFiles = (entry: OverlaySource): ReadonlyMap<string, string> => {
  const overlay = entry.found.manifest?.overlay;
  if (overlay === undefined || entry.row.state() !== 'ready') {
    return new Map();
  }
  return new Map(
    [overlay.panel, ...overlay.assets].map((path) => [
      urlPathOf(path),
      join(entry.found.dir, path),
    ]),
  );
};

const panelOf = async (
  entry: OverlaySource,
  game: 'poe1' | 'poe2',
  deps: Required<Pick<OverlayFilesDeps, 'fs'>> & OverlayFilesDeps,
): Promise<PluginPanel | null> => {
  const overlay = entry.found.manifest?.overlay;
  if (overlay?.games.includes(game) !== true || entry.row.state() !== 'ready') {
    return null;
  }
  // A file gone or unreadable drops the panel from the list, logged with the rule only.
  const hashed = await attempt('overlay file unreadable', async () =>
    Promise.all(
      [...servedFiles(entry)].map(async ([file, path]) => ({
        file,
        hash: hashOf(await deps.fs.readBytes(path)),
      })),
    ),
  );
  if (!hashed.ok) {
    deps.log.warn({ plugin: entry.name, rule: hashed.error.rule }, 'plugin.overlay-unreadable');
    return null;
  }
  const [panel, ...assets] = hashed.value;
  return panel === undefined ? null : { name: entry.name, title: overlay.title, panel, assets };
};

const NOT_FOUND = {
  code: 'not_found',
  message: 'no such plugin overlay file',
} as const satisfies ApiError;

/** Adds the two routes; the token guard covers both. */
export const registerPluginOverlayFiles = (app: FastifyInstance, deps: OverlayFilesDeps): void => {
  const full = { ...deps, fs: deps.fs ?? createFsAdapter() };
  const scope = app.withTypeProvider<ZodTypeProvider>();
  scope.get(
    PLUGIN_PANELS_URL,
    {
      schema: {
        querystring: z.strictObject({ game: z.enum(['poe1', 'poe2']) }),
        response: { ...GUARD_REPLIES, 200: PluginPanelsAnswerSchema, 500: ApiErrorSchema },
      },
    },
    async (request) => {
      const panels = await Promise.all(
        full.entries.map(async (entry) => panelOf(entry, request.query.game, full)),
      );
      return { ok: true as const, panels: panels.filter((p) => p !== null) };
    },
  );
  // The answer is the file's bytes, no JSON (as a Hub asset's): the plain instance sends them unserialized, and the
  // params, already checked by the validator, are read through the same schema.
  app.get(
    '/v1/plugins/:name/overlay/:hash/*',
    {
      schema: {
        params: FileParamsSchema,
        response: {
          ...GUARD_REPLIES,
          400: ApiErrorSchema,
          404: ApiErrorSchema,
          500: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const params = FileParamsSchema.parse(request.params);
      const entry = full.entries.find((e) => e.name === params.name);
      const path = entry === undefined ? undefined : servedFiles(entry).get(params['*']);
      if (path === undefined) {
        return reply.code(404).send(NOT_FOUND);
      }
      const bytes = await full.fs.readBytes(path);
      return reply
        .header('x-content-type-options', 'nosniff')
        .type(fileTypeOf(extname(path)))
        .send(Buffer.from(bytes));
    },
  );
};

// Plugin Hub assets (S48 D-S48-5, R13): each loaded plugin's `hub.page` and `hub.assets` and the files of its `slots` (R31) read once at start, before the server exists, and served under `/hub/plugins/<name>/<hash>/<file>` with the Hub's immutable asset headers, without the token (the open path list, D-S48-8).
import { createHash } from 'node:crypto';
import { extname, join } from 'node:path';
import { ApiErrorSchema } from '@exile-workbench/contracts';
import { PANEL_HASH_LENGTH } from '@exile-workbench/contracts/plugins';
import type { FastifyInstance } from 'fastify';
import type { FsAdapter } from '../../adapters/fs.ts';
import { GUARD_REPLIES } from '../../http/guards.ts';
import { assetTypeOf } from '../../start/hub-build.ts';
import { ASSET_HEADERS } from './headers.ts';

/** A larger file is refused: a Hub page is a bundle, never a data dump. */
const MAX_ASSET_BYTES = 4 * 1024 * 1024;

// The manifest admits `.js` for the page and `.css`, `.png`, `.svg`, `.woff2` for the assets: the Hub's own asset types.

type Asset = { readonly bytes: Uint8Array; readonly type: string };

/** The files of one plugin that are served together or not at all: those of its own screen, or of its views. */
export type PluginHubFiles = {
  readonly name: string;
  readonly dir: string;
  /** The page of its own screen, null for the files of its views. */
  readonly page: string | null;
  /** Every other file, the pages of the views among them. */
  readonly assets: readonly string[];
};

export type PluginAssets = {
  /** Every served path with its bytes and type. */
  readonly files: ReadonlyMap<string, Asset>;
  /** Per plugin name, its page's hashed URL. */
  readonly pages: ReadonlyMap<string, string>;
  /** A view's file by its manifest path: its hashed URL, null when the files of the plugin's views were refused. */
  readonly urlOf: (plugin: string, file: string) => string | null;
};

type AssetDeps = {
  readonly fs: Pick<FsAdapter, 'fileSize' | 'readBytes'>;
  readonly warn: (fields: Readonly<Record<string, unknown>>, line: string) => void;
};

const slashed = (file: string): string => file.replaceAll('\\', '/');

const readOne = async (deps: AssetDeps, dir: string, file: string): Promise<Asset> => {
  const type = assetTypeOf(extname(file).toLowerCase());
  if (type === undefined) {
    throw new Error(`${file}: no content type`);
  }
  const path = join(dir, file);
  if ((await deps.fs.fileSize(path)) > MAX_ASSET_BYTES) {
    throw new Error(`${file}: over ${String(MAX_ASSET_BYTES)} bytes`);
  }
  return { bytes: await deps.fs.readBytes(path), type };
};

// The hash covers every file with its name, so a changed stylesheet moves the page's URL too.
const hashOf = (read: readonly (readonly [string, Asset])[]): string => {
  const hash = createHash('sha256');
  for (const [file, asset] of read) {
    hash.update(`${file}\0`);
    hash.update(asset.bytes);
  }
  return hash.digest('hex').slice(0, PANEL_HASH_LENGTH);
};

const readPlugin = async (
  deps: AssetDeps,
  plugin: PluginHubFiles,
): Promise<{ readonly base: string; readonly files: readonly (readonly [string, Asset])[] }> => {
  // A view may share the page's file or its stylesheet: each is read and hashed once.
  const listed = plugin.page === null ? plugin.assets : [plugin.page, ...plugin.assets];
  const names = [...new Set(listed.map(slashed))];
  const read = await Promise.all(
    names.map(async (file) => [file, await readOne(deps, plugin.dir, file)] as const),
  );
  const base = `/hub/plugins/${plugin.name}/${hashOf(read)}/`;
  return {
    base,
    files: read.map(([file, asset]) => [`${base}${file}`, asset] as const),
  };
};

/** A plugin whose file is missing, too large or of no known type gets no page, logged; the others are kept. */
export const readPluginAssets = async (
  plugins: readonly PluginHubFiles[],
  deps: AssetDeps,
): Promise<PluginAssets> => {
  const files = new Map<string, Asset>();
  const bases = new Map<string, string>();
  const urlOf: PluginAssets['urlOf'] = (plugin, file) => {
    const base = bases.get(plugin);
    return base === undefined ? null : `${base}${slashed(file)}`;
  };
  for (const plugin of plugins) {
    const read = await readPlugin(deps, plugin).then(
      (value) => ({ ok: true, value }) as const,
      (error: unknown) => ({ ok: false, error }) as const,
    );
    if (read.ok) {
      bases.set(plugin.name, read.value.base);
      read.value.files.forEach(([path, asset]) => files.set(path, asset));
    } else {
      deps.warn({ plugin: plugin.name, err: read.error }, 'plugin.hub-assets-refused');
    }
  }
  const pages = new Map(
    plugins.flatMap(({ name, page }) => {
      const url = page === null ? null : urlOf(name, page);
      return url === null ? [] : [[name, url] as const];
    }),
  );
  return { files, pages, urlOf };
};

/** One exact GET route per file, as the Hub's own assets (S14 R5). */
export const registerPluginAssets = (app: FastifyInstance, assets: PluginAssets): void => {
  for (const [path, asset] of assets.files) {
    app.get(
      path,
      { schema: { response: { ...GUARD_REPLIES, 500: ApiErrorSchema } } },
      async (_request, reply) => reply.headers(ASSET_HEADERS).type(asset.type).send(asset.bytes),
    );
  }
};

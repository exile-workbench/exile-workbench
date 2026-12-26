// readHubBuild (S14 R2, HS7): the Hub's Vite build read once at start. Documents are the *.html files at its root, each split at its one token placeholder; assets the files directly under assets/ by an extension allow-list, 32 MiB in all. Any other shape refuses with the file named.
import { Buffer } from 'node:buffer';
import { extname, join } from 'node:path';
import type { Result } from '@exile-workbench/contracts';
import type { Logger } from 'pino';
import type { Clock } from '../adapters/clock.ts';
import { createFsAdapter, describeFsError, type FsAdapter } from '../adapters/fs.ts';
import { createBus, type Bus } from '../bus.ts';
import { createScreenRegistry, type ScreenRegistry } from '../screens-registry.ts';

/** The meta every Hub document carries once; the daemon writes the token into it per answer. */
export const PLACEHOLDER = '<meta name="ew-token" content="">';

type HubDocument = { readonly head: string; readonly tail: string };
type HubAsset = { readonly bytes: Buffer; readonly type: string };

export type HubBuild = {
  /** By route path: `/hub/` for index.html, `/hub/<name>.html` for the others. */
  readonly documents: ReadonlyMap<string, HubDocument>;
  /** By route path: `/hub/assets/<file>`. */
  readonly assets: ReadonlyMap<string, HubAsset>;
};

const MAX_BYTES = 32 * 1024 * 1024;

const ASSET_TYPES = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
} as const satisfies Readonly<Record<string, string>>;

/** The content type of an allowed extension (with its dot), undefined for any other (an own key only); plugin files share it. */
export const assetTypeOf = (ext: string): string | undefined => {
  const types: Readonly<Record<string, string>> = ASSET_TYPES;
  return Object.hasOwn(types, ext) ? types[ext] : undefined;
};

// The default sort's order (UTF-16 code units), written out.
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

const refuse = (error: string): Result<HubBuild, string> => ({ ok: false, error });

const documentPath = (name: string): string => (name === 'index.html' ? '/hub/' : `/hub/${name}`);

type Step<T> = Result<T, string>;

const readDocuments = async (
  dir: string,
  names: readonly string[],
  fs: Pick<FsAdapter, 'readBytes'>,
): Promise<Step<{ documents: Map<string, HubDocument>; bytes: number }>> => {
  const documents = new Map<string, HubDocument>();
  let bytes = 0;
  for (const name of names) {
    const raw = await fs.readBytes(join(dir, name));
    bytes += raw.byteLength;
    const text = Buffer.from(raw).toString('utf8');
    const parts = text.split(PLACEHOLDER);
    if (parts.length !== 2) {
      return {
        ok: false,
        error: `${name} holds ${String(parts.length - 1)} placeholders, the Hub build needs exactly 1`,
      };
    }
    documents.set(documentPath(name), { head: parts[0] ?? '', tail: parts[1] ?? '' });
  }
  return { ok: true, value: { documents, bytes } };
};

const readAssets = async (
  dir: string,
  fs: Pick<FsAdapter, 'kind' | 'readBytes' | 'listNames'>,
): Promise<Step<{ assets: Map<string, HubAsset>; bytes: number }>> => {
  const assets = new Map<string, HubAsset>();
  let bytes = 0;
  const folder = join(dir, 'assets');
  const names = (await fs.kind(folder)) === 'dir' ? await fs.listNames(folder) : [];
  for (const name of names.toSorted(byCodeUnit)) {
    const path = join(folder, name);
    if ((await fs.kind(path)) !== 'file') {
      return { ok: false, error: `assets/${name} is not a file: the Hub build holds no subfolder` };
    }
    const type = assetTypeOf(extname(name));
    if (type === undefined) {
      return { ok: false, error: `assets/${name} is not a .js, .css, .woff2, .svg or .png file` };
    }
    const raw = await fs.readBytes(path);
    bytes += raw.byteLength;
    assets.set(`/hub/assets/${name}`, { bytes: Buffer.from(raw), type });
  }
  return { ok: true, value: { assets, bytes } };
};

/** The listing of `dir`, or the refusal naming the file that broke it. */
export const readHubBuild = async (
  dir: string,
  fs: Pick<FsAdapter, 'kind' | 'readBytes' | 'listNames'>,
): Promise<Result<HubBuild, string>> => {
  try {
    if ((await fs.kind(dir)) !== 'dir') {
      return refuse(`the Hub is not built: ${dir} is absent`);
    }
    const names = (await fs.listNames(dir)).toSorted(byCodeUnit);
    const html = names.filter((name) => extname(name) === '.html');
    if (!html.includes('index.html')) {
      return refuse(`index.html is missing from ${dir}`);
    }
    const documents = await readDocuments(dir, html, fs);
    if (!documents.ok) {
      return documents;
    }
    const assets = await readAssets(dir, fs);
    if (!assets.ok) {
      return assets;
    }
    if (documents.value.bytes + assets.value.bytes > MAX_BYTES) {
      return refuse(`the Hub build in ${dir} is over 32 MiB`);
    }
    return {
      ok: true,
      value: { documents: documents.value.documents, assets: assets.value.assets },
    };
  } catch (error) {
    return refuse(`the Hub build in ${dir} did not read: ${describeFsError(error)}`);
  }
};

export type PreparedHub = {
  readonly hubBuild: Result<HubBuild, string>;
  readonly hub: { readonly registry: ScreenRegistry; readonly bus: Bus };
};

/** S14 R2, R6: the listing (read before the server, whose guards need its open set at construction), the screen registry and the root bus. */
export const prepareHub = async (
  hubDir: string,
  clock: Pick<Clock, 'nowMs'>,
  logger: Logger,
): Promise<PreparedHub> => {
  const hubBuild = await readHubBuild(hubDir, createFsAdapter());
  return {
    hubBuild,
    hub: {
      registry: createScreenRegistry(),
      bus: createBus({ nowMs: clock.nowMs, log: logger.child({ part: 'bus' }) }),
    },
  };
};

// The esbuild inject file of the EE2 core bundle (S6 R14): the bundle's fetch, document and BASE_URL, module-local, so the daemon's globals stay untouched.
type ReadBytes = (relPath: string) => Uint8Array | null;

// The bundle is one module instance per process: the loader binds the reader once, before init.
// eslint-disable-next-line no-restricted-syntax -- the bundle's one data reader slot (R14), bound by bindData
const reader: { read: ReadBytes | null } = { read: null };

/** The data folder: the folder holding the bundle, so the bundle and its data move together. */
const baseUrl = (): string => new URL('./', import.meta.url).href;

/** EE2's import.meta.env.BASE_URL (define maps it here): the data folder's file URL, read when EE2 reads it. */
export const ee2Env = {
  get baseUrl(): string {
    return baseUrl();
  },
} as const;

/** EE2's document: updateConfig sets the root font size on it; inject reaches the bundled Vue too, whose runtime-dom creates a template element at load. */
export const document = {
  documentElement: { style: { fontSize: '' } },
  createElement: (): object => ({}),
} as const;

/** Binds the reader the bundle's fetch answers through: relPath is the URL under the data folder, as data/en/items.ndjson. */
export const bindData = (read: ReadBytes): void => {
  reader.read = read;
};

/** EE2's fetch: reads only files under the data folder through the bound reader and refuses any other URL. */
export const fetch = async (input: string | URL): Promise<Response> => {
  const href = String(input);
  const base = baseUrl();
  if (!href.startsWith(base)) {
    throw new Error(`ee2 core: refused fetch of ${href}, only the data folder is read`);
  }
  const relPath = href.slice(base.length);
  const bytes = reader.read?.(relPath) ?? null;
  if (bytes === null) {
    throw new Error(`ee2 core: data file ${relPath} is missing`);
  }
  return Promise.resolve(new Response(new Uint8Array(bytes)));
};

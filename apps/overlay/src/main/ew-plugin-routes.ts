// Main's plugin routes (S48 D-S48-6, R14): `/ew/plugins` (the panels of a game), `/ew/plugins/<name>/<hash>/<file>`
// (a panel file, refused 502 unless its SHA-256 starts with <hash>), `/ew/plugins/<name>/api/<path>` (forwarded to the
// plugin's own `/v1/plugins/<name>/` prefix, the token added by the daemon client) and `/ew/plugins/<name>/open` (an
// `https:` URL to the default browser). A name failing LOCAL_ID is refused before any daemon path is built.
import { createHash } from 'node:crypto';
import { parseJson } from '@exile-workbench/contracts';
import { PANEL_HASH, PLUGIN_NAME } from '@exile-workbench/contracts/plugins';
import { z } from 'zod';

const PLUGINS_PREFIX = '/ew/plugins';
const JSON_TYPE = 'application/json';

/** One hop of the daemon client to a plugin route, the token added by the client; the answer's bytes untouched. */
export type PluginHop = (hop: {
  readonly method: 'GET' | 'POST';
  /** `/v1/plugin-panels?...` or `/v1/plugins/<name>/...`, built here after the name check. */
  readonly path: string;
  readonly body: string | null;
  readonly gone: AbortSignal;
}) => Promise<
  | {
      readonly kind: 'answer';
      readonly status: number;
      readonly bytes: Uint8Array;
      readonly contentType: string | null;
    }
  | { readonly kind: 'unreachable' | 'no-token' | 'hung-up'; readonly cause: string }
>;

/** A plugin route's answer; `binary` = the body is bytes written as latin1 (one char per byte). */
export type PluginReply = {
  readonly status: number;
  readonly body: string;
  readonly contentType: string;
  readonly binary: boolean;
};

export type PluginAsk = {
  readonly method: string;
  /** The path and query as the renderer sent them. */
  readonly url: string;
  readonly body: string;
  readonly gone: AbortSignal;
  /** Absent = a daemon client without the plugin hop (answered 503). */
  readonly hop: PluginHop | undefined;
  /** Electron's `shell.openExternal`; absent = 503. */
  readonly openExternal: ((url: string) => Promise<void>) | undefined;
};

/** The renderer hung up: nothing is written. */
const PLUGIN_HUNG_UP = null;

export const isPluginPath = (path: string): boolean =>
  path === PLUGINS_PREFIX || path.startsWith(`${PLUGINS_PREFIX}/`);

const refuse = (status: number, error: string): PluginReply => ({
  status,
  body: JSON.stringify({ ok: false, error }),
  contentType: JSON_TYPE,
  binary: false,
});

const bytesText = (bytes: Uint8Array): string => Buffer.from(bytes).toString('latin1');

// A segment that a URL parser would fold into its parent (`.`, `..`, their %2e forms) or read as a separator (`\`, and
// the encoded separators with them): forwarded, it would leave the plugin's prefix with main's token on the hop.
const safeSegment = (segment: string): boolean => {
  const dots = segment.toLowerCase().replaceAll('%2e', '.');
  return (
    segment !== '' &&
    dots !== '.' &&
    dots !== '..' &&
    !segment.includes('\\') &&
    !/%(2f|5c)/iu.test(segment)
  );
};

type Hopped = Awaited<ReturnType<PluginHop>>;

const notAnswered = (answer: Exclude<Hopped, { kind: 'answer' }>): PluginReply | null =>
  answer.kind === 'hung-up' ? PLUGIN_HUNG_UP : refuse(502, answer.cause);

const passThrough = (answer: Hopped): PluginReply | null =>
  answer.kind === 'answer'
    ? {
        status: answer.status,
        body: bytesText(answer.bytes),
        contentType: answer.contentType ?? JSON_TYPE,
        binary: true,
      }
    : notAnswered(answer);

const sha12 = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex').slice(0, 12);

const GameSchema = z.enum(['poe1', 'poe2']);

const listOf = async (
  ask: PluginAsk,
  hop: PluginHop,
  query: string,
): Promise<PluginReply | null> => {
  const game = GameSchema.safeParse(new URLSearchParams(query).get('game'));
  if (ask.method !== 'GET') {
    return refuse(405, 'method not allowed');
  }
  if (!game.success) {
    return refuse(400, 'not a game');
  }
  const path = `/v1/plugin-panels?game=${game.data}`;
  return passThrough(await hop({ method: 'GET', path, body: null, gone: ask.gone }));
};

const fileOf = async (
  ask: PluginAsk,
  hop: PluginHop,
  at: { readonly name: string; readonly hash: string; readonly file: readonly string[] },
): Promise<PluginReply | null> => {
  if (!PANEL_HASH.test(at.hash) || !at.file.every(safeSegment)) {
    return refuse(400, 'not a plugin file');
  }
  if (ask.method !== 'GET') {
    return refuse(405, 'method not allowed');
  }
  const path = `/v1/plugins/${at.name}/overlay/${at.hash}/${at.file.join('/')}`;
  const answer = await hop({ method: 'GET', path, body: null, gone: ask.gone });
  if (answer.kind === 'answer' && answer.status === 200 && sha12(answer.bytes) !== at.hash) {
    return refuse(502, 'plugin file does not match its hash');
  }
  return passThrough(answer);
};

const apiOf = async (
  ask: PluginAsk,
  hop: PluginHop,
  at: { readonly name: string; readonly rest: readonly string[]; readonly query: string },
): Promise<PluginReply | null> => {
  if (!at.rest.every(safeSegment)) {
    return refuse(400, 'not a plugin path');
  }
  if (ask.method !== 'GET' && ask.method !== 'POST') {
    return refuse(405, 'method not allowed');
  }
  const search = at.query === '' ? '' : `?${at.query}`;
  const path = `/v1/plugins/${at.name}/${at.rest.join('/')}${search}`;
  const body = ask.method === 'POST' ? ask.body : null;
  return passThrough(await hop({ method: ask.method, path, body, gone: ask.gone }));
};

const OpenSchema = z.strictObject({ url: z.string().min(1).max(2048) });

// D-S48-6: main opens an `https:` URL only; the page's own check is not trusted.
const httpsOf = (body: string): string | null => {
  const parsed = parseJson(body, OpenSchema, 'PluginOpen');
  const url = parsed.ok && URL.canParse(parsed.value.url) ? new URL(parsed.value.url) : null;
  return url?.protocol === 'https:' ? url.href : null;
};

const openOf = async (ask: PluginAsk): Promise<PluginReply> => {
  if (ask.method !== 'POST') {
    return refuse(405, 'method not allowed');
  }
  const url = httpsOf(ask.body);
  if (url === null) {
    return refuse(400, 'only an https URL opens');
  }
  if (ask.openExternal === undefined) {
    return refuse(503, 'overlay main opens no URL');
  }
  await ask.openExternal(url);
  return { status: 200, body: '{"ok":true}', contentType: JSON_TYPE, binary: false };
};

/** One `/ew/plugins` ask, already from main's own page (the caller checked); null = the renderer hung up. */
export const pluginAnswer = async (ask: PluginAsk): Promise<PluginReply | null> => {
  const mark = ask.url.indexOf('?');
  const path = mark === -1 ? ask.url : ask.url.slice(0, mark);
  const query = mark === -1 ? '' : ask.url.slice(mark + 1);
  const [name, kind, ...rest] = path.slice(PLUGINS_PREFIX.length + 1).split('/');
  if (path !== PLUGINS_PREFIX && (name === undefined || !PLUGIN_NAME.test(name))) {
    return refuse(400, 'not a plugin name');
  }
  if (kind === 'open' && rest.length === 0) {
    return openOf(ask);
  }
  const hop = ask.hop;
  if (hop === undefined) {
    return refuse(503, 'the daemon client has no plugin route');
  }
  if (path === PLUGINS_PREFIX || name === undefined) {
    return listOf(ask, hop, query);
  }
  if (kind === 'api') {
    return apiOf(ask, hop, { name, rest, query });
  }
  return kind === undefined || rest.length === 0
    ? refuse(404, 'not found')
    : fileOf(ask, hop, { name, hash: kind, file: rest });
};

// EE2's price reads (S17 R24, X73): the page's three files under `/proxy/api.exiledexchange2.dev/` are answered by main
// and the daemon client from the stored poe.ninja pass. The host is matched as a request path only, never contacted.
import type { Result } from '@exile-workbench/contracts';
import type { DaemonClient } from '../daemon-client/client.ts';
import type { EwDaemon } from '../ew-routes.ts';

/** What main writes back, as proxy-routes' ProxyAnswer (declared here: proxy-routes imports this file). */
type ProxyAnswer = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
};

const TEXT_TYPE = 'text/plain; charset=utf-8';
const JSON_TYPE = 'application/json';

/** The page spells these two leagues in lower case on this host (`EP:245-262`). */
const LEAGUE_OF_SEGMENT: Readonly<Record<string, string>> = {
  standard: 'Standard',
  hardcore: 'Hardcore',
} as const;

type PricesClient = Pick<DaemonClient, 'ninjaEe2'>;
type Ee2Path = Parameters<DaemonClient['ninjaEe2']>[0];

/** What one read is: answered here, asked of the daemon, or refused. */
type Read =
  | { readonly kind: 'drop-table' }
  | { readonly kind: 'daemon'; readonly path: Ee2Path }
  | { readonly kind: 'refused' };

// Plain text, never JSON: EE2 parses the body, so a failure lands in its catch and its last prices stay (`EP:233-235`).
const failure = (status: number, text: string): ProxyAnswer => ({
  status,
  headers: { 'content-type': TEXT_TYPE },
  body: `ee2 prices: ${text}`,
});

const undecodable = (error: unknown): Result<never, string> => ({
  ok: false,
  error: String(error),
});

const decoded = (segment: string): Result<string, string> => {
  try {
    return { ok: true, value: decodeURIComponent(segment) };
  } catch (error) {
    return undecodable(error);
  }
};

const overviewOf = (segment: string): Read => {
  const league = decoded(segment);
  if (!league.ok) {
    return { kind: 'refused' };
  }
  const named = LEAGUE_OF_SEGMENT[league.value] ?? league.value;
  return { kind: 'daemon', path: `overview?league=${encodeURIComponent(named)}` };
};

/** `proxy/<dir>/<file>` after the host, the query ignored (`pricer: main/src/poe2-prices.ts:24-51`). */
const readOf = (rest: string): Read => {
  const [path = ''] = rest.split(/[?#]/u);
  const parts = path.split('/');
  if (parts.length !== 3 || parts[0] !== 'proxy') {
    return { kind: 'refused' };
  }
  const [, dir = '', file = ''] = parts;
  if (dir === 'data') {
    if (file === 'item-drop.json') {
      return { kind: 'drop-table' };
    }
    return file === 'namespaceMap.json'
      ? { kind: 'daemon', path: 'namespace-map' }
      : { kind: 'refused' };
  }
  return file === 'overviewData.json' && dir !== '' ? overviewOf(dir) : { kind: 'refused' };
};

const canReadPrices = (client: object): client is PricesClient =>
  'ninjaEe2' in client && typeof client.ninjaEe2 === 'function';

const askDaemon = async (path: Ee2Path, daemon: () => Promise<EwDaemon>): Promise<ProxyAnswer> => {
  const state = await daemon();
  if (state.kind === 'failed') {
    return failure(502, `daemon unavailable: ${state.reason}`);
  }
  if (!canReadPrices(state.client)) {
    return failure(502, 'daemon client has no price reads');
  }
  const reply = await state.client.ninjaEe2(path);
  if (reply.kind !== 'answer') {
    return failure(502, reply.cause);
  }
  return {
    status: reply.status,
    headers: reply.contentType === null ? {} : { 'content-type': reply.contentType },
    body: reply.body,
  };
};

/** Answers one read of `api.exiledexchange2.dev/<rest>` (`rest` with its query) without contacting the host. */
export const ee2Read = async (
  method: string,
  rest: string,
  daemon: () => Promise<EwDaemon>,
): Promise<ProxyAnswer> => {
  if (method !== 'GET') {
    return failure(405, 'GET only');
  }
  const read = readOf(rest);
  switch (read.kind) {
    case 'drop-table':
      // D-S17-8: no source of ours carries drop data.
      return { status: 200, headers: { 'content-type': JSON_TYPE }, body: '[]' };
    case 'daemon':
      return askDaemon(read.path, daemon);
    case 'refused':
      return failure(403, 'path not allowed');
  }
};

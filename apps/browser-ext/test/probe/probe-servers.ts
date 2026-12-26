// The platform probe's loopback servers (S32 Task 3): an echo server that records each request's Origin, a plain page server, and the HTTPS stub of the mapped trade host. Exports startProbeServers, readSeen and the Seen shape.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { closeServer, listenLoopback } from '@exile-workbench/config/testing';
import type { Worker } from 'playwright';
import { generate } from 'selfsigned';

/** One answer the stub worker's onHeadersReceived saw. */
export type Seen = {
  readonly url: string;
  readonly status: number;
  readonly initiator: string | null;
  readonly type: string;
  readonly pacing: readonly string[];
};

export type ProbeServers = {
  readonly echoPort: number;
  readonly pagePort: number;
  readonly tlsPort: number;
  /** The Origin header each echo request arrived with, by `<method> <path>`; 'absent' when none. */
  readonly echoed: ReadonlyMap<string, string>;
  readonly close: () => Promise<void>;
};

const PAGE = '<!doctype html><title>probe page</title><p>probe</p>';

// A trade-like page whose script sends the API request `api`, then `/other`, and writes both statuses into its title.
const tradePage = (api: string): string =>
  [
    '<!doctype html><title>loading</title><script>',
    `(async () => { const a = await fetch(${JSON.stringify(api)}, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });`,
    "const b = await fetch('/other'); document.title = 'done ' + a.status + ' ' + b.status; })();",
    '</script>',
  ].join('');

// The mapped host's pages: one under /trade/ (a host permission path), one outside it.
const TRADE_PAGES = [
  { path: '/trade/x', api: '/api/trade/search/x' },
  { path: '/elsewhere', api: '/api/trade/search/y' },
] as const;

// The pacing headers of S2 AC2's recorded search answer shape.
const PACING = {
  'x-rate-limit-policy': 'trade-search-request-limit',
  'x-rate-limit-ip': '5:10:60',
  'x-rate-limit-ip-state': '1:10:0',
} as const;

const trade = (req: IncomingMessage, res: ServerResponse): void => {
  req.resume();
  const url = req.url ?? '';
  const pageApi = TRADE_PAGES.find((p) => p.path === url)?.api;
  if (pageApi !== undefined) {
    res.writeHead(200, { 'content-type': 'text/html' }).end(tradePage(pageApi));
  } else if (url.startsWith('/api/trade/')) {
    res.writeHead(200, { 'content-type': 'application/json', ...PACING }).end('{}');
  } else {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('other');
  }
};

/** Starts the three servers on 127.0.0.1 port 0, the HTTPS one with a certificate made in memory for `host`. */
export const startProbeServers = async (host: string): Promise<ProbeServers> => {
  const echoed = new Map<string, string>();
  const echo = createServer((req, res) => {
    echoed.set(`${req.method ?? ''} ${req.url ?? ''}`, req.headers.origin ?? 'absent');
    req.resume();
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
  });
  const page = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
  });
  const pems = await generate([{ name: 'commonName', value: host }], {
    keySize: 2048,
    algorithm: 'sha256',
  });
  const tls = createTlsServer({ key: pems.private, cert: pems.cert }, trade);
  const servers = [echo, page, tls];
  return {
    echoPort: await listenLoopback(echo),
    pagePort: await listenLoopback(page),
    tlsPort: await listenLoopback(tls),
    echoed,
    close: async () => {
      await Promise.all(servers.map(closeServer));
    },
  };
};

/** The URLs the stub's second listener, filtered to the API path, recorded (its `probeFiltered` global). */
export const readFiltered = async (worker: Worker): Promise<readonly string[]> =>
  worker.evaluate((): string[] => {
    const value: unknown = Reflect.get(globalThis, 'probeFiltered');
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  });

/** What the stub worker recorded so far (its `probeSeen` global). */
export const readSeen = async (worker: Worker): Promise<readonly Seen[]> =>
  worker.evaluate((): Seen[] => {
    const value: unknown = Reflect.get(globalThis, 'probeSeen');
    return Array.isArray(value) ? value.filter((v): v is Seen => typeof v === 'object') : [];
  });

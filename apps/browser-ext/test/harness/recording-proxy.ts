// The e2e harness's view of what reached the temp daemon (S32 AC12, AC13): a loopback proxy on port 0 in front of the daemon that forwards every request unchanged but its Host, and records each request's method, path, body and the daemon's status and answer. The extension is paired with the proxy's origin. Exports startRecordingProxy.
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { closeServer, listenLoopback } from '@exile-workbench/config/testing';

type ProxiedCall = {
  readonly method: string;
  readonly path: string;
  readonly body: string;
  readonly status: number;
  readonly answer: string;
};

export type RecordingProxy = {
  readonly port: number;
  /** Every call the daemon answered, in arrival order. */
  readonly calls: readonly ProxiedCall[];
  readonly close: () => Promise<void>;
};

const readAll = async (stream: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString('utf8');
};

/** Starts the proxy in front of the daemon on `daemonPort`; a daemon that does not answer is a 502 to the caller. */
export const startRecordingProxy = async (daemonPort: number): Promise<RecordingProxy> => {
  const calls: ProxiedCall[] = [];
  const forward = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const body = await readAll(req);
    const method = req.method ?? 'GET';
    const path = req.url ?? '/';
    const upstream = request({
      host: '127.0.0.1',
      port: daemonPort,
      method,
      path,
      headers: { ...req.headers, host: `127.0.0.1:${String(daemonPort)}` },
      signal: AbortSignal.timeout(5000),
    });
    upstream.on('response', (answer) => {
      readAll(answer).then(
        (text) => {
          calls.push({ method, path, body, status: answer.statusCode ?? 0, answer: text });
          res.writeHead(answer.statusCode ?? 502, answer.headers).end(text);
        },
        () => res.writeHead(502).end(),
      );
    });
    upstream.on('error', () => {
      res.writeHead(502).end();
    });
    upstream.end(body);
  };
  const server = createServer((req, res) => {
    forward(req, res).catch(() => {
      res.writeHead(502).end();
    });
  });
  return { port: await listenLoopback(server), calls, close: async () => closeServer(server) };
};

// A fake daemon bundle for the launcher's module test (S6 AC25), run by Node's type stripping: `node fake-bundle.ts --data-dir <dir>`.
// It reads daemon.port from <dir>/settings.json and its script from <dir>/fake-bundle.json:
// `{ "fail": "<line>" }` writes the line to stderr and exits 1, else it writes <dir>/daemon-token,
// answers GET /status (ready from the `readyAfterPolls`+1-th answer on) and on an authorised
// POST /shutdown appends a line to <dir>/shutdown.log and exits 0.
import { randomBytes } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJson } from '@exile-workbench/contracts';
import { z } from 'zod';

const SettingsSchema = z.looseObject({ daemon: z.looseObject({ port: z.number().int() }) });
const ScriptSchema = z.strictObject({
  fail: z.string().optional(),
  readyAfterPolls: z.number().int().optional(),
});

const readJson = <T>(dataDir: string, name: string, schema: z.ZodType<T>): T => {
  const parsed = parseJson(readFileSync(join(dataDir, name), 'utf8'), schema, name);
  if (!parsed.ok) {
    throw new Error(`fake-bundle: ${name} refused`);
  }
  return parsed.value;
};

const serve = (dataDir: string, port: number, readyAfterPolls: number): void => {
  const token = randomBytes(32).toString('hex');
  const polls = { count: 0 };
  const server = createServer((request, response) => {
    const route = `${request.method ?? 'GET'} ${request.url ?? '/'}`;
    if (route === 'GET /status') {
      polls.count += 1;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ protocol: 1, ready: polls.count > readyAfterPolls }));
      return;
    }
    if (route === 'POST /shutdown' && request.headers['x-apt-token'] === token) {
      appendFileSync(join(dataDir, 'shutdown.log'), 'shutdown\n');
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"ok":true}', () => {
        server.close();
        server.closeAllConnections();
      });
      return;
    }
    response.writeHead(401, { 'content-type': 'application/json' });
    response.end('{"ok":false}');
  });
  server.listen(port, '127.0.0.1', () => {
    writeFileSync(join(dataDir, 'daemon-token'), token);
  });
};

const run = (): void => {
  const dataDir = process.argv[process.argv.indexOf('--data-dir') + 1];
  if (dataDir === undefined) {
    process.stderr.write('fake-bundle: --data-dir missing\n');
    process.exitCode = 2;
    return;
  }
  const settings = readJson(dataDir, 'settings.json', SettingsSchema);
  const script = readJson(dataDir, 'fake-bundle.json', ScriptSchema);
  if (script.fail !== undefined) {
    process.stderr.write(`starting\n${script.fail}\n`);
    process.exitCode = 1;
    return;
  }
  serve(dataDir, settings.daemon.port, script.readyAfterPolls ?? 0);
};

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  run();
}

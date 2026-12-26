// @layer module. S5 R18, S7 R8: the daemon's stop bound cuts a store close by ending the process; every committed write survives the cut, only what the close had not yet written is lost.
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';

const urlOf = (...parts: string[]): string =>
  JSON.stringify(pathToFileURL(join(import.meta.dirname, ...parts)).href);

// Both children open the store as the daemon does (the open makes the data folder); the second also removes it.
const OPEN = (dataDir: string): string => `
const { openStore } = await import(${urlOf('open.ts')});
const { M1_FOLDERS } = await import(${urlOf('..', 'testing', 'migrated-db.ts')});
const clocks = {
  nowMs: () => Date.now(),
  monoMs: () => performance.now(),
  setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
};
const logger = { info() {}, warn() {}, error() {} };
const opened = await openStore({ dataDir: ${JSON.stringify(dataDir)}, game: 'poe2', migrations: M1_FOLDERS, clocks, logger, settingsSchemas: {} });
if (!opened.ok) { process.stdout.write('open failed ' + opened.error.code); process.exit(4); }
const store = opened.value;
`;

// One write committed, one put still queued, then the close begins and the process ends before it can flush: the
// worst case of a cut, before the close's flush, clean flag and checkpoint.
const CUT = (dataDir: string): string => `${OPEN(dataDir)}
await store.meta.putDurable('bank_snapshot:committed', 'before-cut');
store.meta.put('bank_snapshot:pending', 'queued');
void store.close();
process.exit(1);
`;

// The folder goes on every exit of this child, a failed open included, so a failed run leaves nothing in the temp folder.
const READ_BACK = (dataDir: string): string => `
const { rmSync } = await import('node:fs');
process.on('exit', () => rmSync(${JSON.stringify(dataDir)}, { recursive: true, force: true }));
${OPEN(dataDir)}
const value = (key) => { const read = store.meta.get(key); return read.ok ? String(read.value) : 'error'; };
const line = 'committed=' + value('bank_snapshot:committed') + ' pending=' + value('bank_snapshot:pending') + ' clean=' + String(store.health().cleanStart);
await store.close();
process.stdout.write(line);
`;

const runChild = async (script: string): Promise<{ code: unknown; out: string }> => {
  const child = spawnTracked(process.execPath, ['--input-type=module', '-e', script], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const chunks: Buffer[] = [];
  child.stdout?.on('data', (chunk: Buffer) => {
    chunks.push(chunk);
  });
  const exited: unknown[] = await once(child, 'exit');
  return { code: exited[0], out: Buffer.concat(chunks).toString('utf8') };
};

// Its slowest test takes 1108 ms alone, 4736 ms held to 0.3 of a core (11.12.2026): about 3x that, stretched by the gate's load factor.
const TEST_TIMEOUT_MS = loadScaledMs(15_000);

describe('a cut store close (S7 R8)', { timeout: TEST_TIMEOUT_MS }, () => {
  it('keeps every committed write and loses only the put not yet written: the next open reads it, with no clean flag', async () => {
    const dataDir = join(tmpdir(), `ew-store-cut-${randomUUID()}`);

    const cut = await runChild(CUT(dataDir));
    const read = await runChild(READ_BACK(dataDir));

    expect(cut.code).toBe(1);
    expect(read).toEqual({ code: 0, out: 'committed=before-cut pending=null clean=false' });
  });
});

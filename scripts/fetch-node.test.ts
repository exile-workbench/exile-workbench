// @layer module. The pinned node.exe check (S7 R11, AC12): a node.exe or a zip whose sha256 differs is refused naming both hashes, all offline.
// eslint-disable-next-line no-restricted-imports -- the test plants fake node.exe and zip files in its own temp folder
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnTracked } from '@exile-workbench/config/testing';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('fetch-node.mjs', import.meta.url));
const PINNED_FILE = fileURLToPath(new URL('../tools/node/node.sha256', import.meta.url));
const ZIP_NAME = 'node-v24.22.1-win-x64.zip';
const ZIP_SHA256 = 'd2046d28c2c3dcd211ac5145c0bf30e2047ef9dfb306693c8c6e2eccd8b95fa5';

type Run = { readonly code: number | null; readonly stderr: string };

const run = async (args: readonly string[]): Promise<Run> => {
  const child = spawnTracked(process.execPath, [SCRIPT, ...args], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const err: string[] = [];
  child.stderr?.on('data', (chunk: Buffer) => err.push(chunk.toString('utf8')));
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  return { code, stderr: err.join('') };
};

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

describe('fetch-node', () => {
  const folders: string[] = [];
  const folder = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-fetch-node-'));
    folders.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of folders.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a node.exe with another sha256 fails naming both hashes', async () => {
    const dir = folder();
    const fake = Buffer.from('not the pinned node.exe');
    writeFileSync(join(dir, 'node.exe'), fake);
    const pinned = readFileSync(PINNED_FILE, 'ascii').trim();

    const result = await run(['--verify', '--dir', dir]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(pinned);
    expect(result.stderr).toContain(sha256(fake));
  });

  it('a missing node.exe fails naming the fetch command', async () => {
    const result = await run(['--verify', '--dir', folder()]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('node scripts/fetch-node.mjs');
  });

  it('a zip with another sha256 is refused naming both hashes and leaves no partial file', async () => {
    const dir = folder();
    const source = join(folder(), ZIP_NAME);
    const fake = Buffer.from('not the pinned zip');
    writeFileSync(source, fake);

    const result = await run(['--zip', source, '--dir', dir]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(ZIP_SHA256);
    expect(result.stderr).toContain(sha256(fake));
    expect(existsSync(join(dir, `${ZIP_NAME}.part`))).toBe(false);
    expect(existsSync(join(dir, ZIP_NAME))).toBe(false);
    expect(existsSync(join(dir, 'node.exe'))).toBe(false);
    expect(readFileSync(source)).toEqual(fake);
  });

  it('a download that never answers is refused after its timeout, naming it', async () => {
    const { download, Refusal } = await import('./fetch-node.mjs');
    // A server that never answers: the injected fetch settles only when the signal aborts.
    const stalled: typeof fetch = async (_url, init) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (signal === undefined || signal === null) {
          reject(new Error('download passed no signal'));
          return;
        }
        signal.addEventListener('abort', () => {
          reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
        });
      });

    const refused = download('https://nodejs.invalid/node.zip', { fetch: stalled, timeoutMs: 20 });

    await expect(refused).rejects.toBeInstanceOf(Refusal);
    await expect(refused).rejects.toThrow(
      'GET https://nodejs.invalid/node.zip timed out after 20 ms',
    );
  });
});

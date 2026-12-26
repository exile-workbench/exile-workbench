// The pinned runtime (S7 R11, ADR-0009): fetches node.exe v24.22.1 win-x64 and its LICENSE (S38 R7) into tools/node/ and checks both hashes; --verify only checks the node.exe already there.
// Usage: node scripts/fetch-node.mjs [--zip <local zip>] [--dir <folder>] | --verify [--dir <folder>]. Exit 0 good, 1 refused, 2 bad usage.
// eslint-disable-next-line no-restricted-imports -- the script writes the runtime folder and runs tar
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
// eslint-disable-next-line no-restricted-imports -- the script writes the runtime folder
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import console from 'node:console';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';

const VERSION = 'v24.22.1';
const STEM = `node-${VERSION}-win-x64`;
const ZIP_NAME = `${STEM}.zip`;
const ZIP_URL = `https://nodejs.org/dist/${VERSION}/${ZIP_NAME}`;
// Equal to nodejs.org SHASUMS256.txt for this zip (the skeleton spike).
const ZIP_SHA256 = 'd2046d28c2c3dcd211ac5145c0bf30e2047ef9dfb306693c8c6e2eccd8b95fa5';
const PINNED_FILE = fileURLToPath(new URL('../tools/node/node.sha256', import.meta.url));
const DEFAULT_DIR = fileURLToPath(new URL('../tools/node/', import.meta.url));
const FETCH_COMMAND = 'node scripts/fetch-node.mjs';
const DOWNLOAD_TIMEOUT_MS = 120_000;

export class Refusal extends Error {}

/** @param {Uint8Array} bytes */
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

const pinnedExeHash = () => readFileSync(PINNED_FILE, 'ascii').trim();

/** @param {string} dir */
const verifyExe = (dir) => {
  const exe = join(dir, 'node.exe');
  if (!existsSync(exe)) {
    throw new Refusal(`node.exe missing: ${exe}. Fix: run ${FETCH_COMMAND}`);
  }
  const expected = pinnedExeHash();
  const actual = sha256(readFileSync(exe));
  if (actual !== expected) {
    throw new Refusal(
      `node.exe sha256 mismatch: expected ${expected}, got ${actual} (${exe}). Fix: delete it and run ${FETCH_COMMAND}`,
    );
  }
  return exe;
};

/**
 * The download ends after timeoutMs, body included: a stalled nodejs.org never hangs the script.
 * @param {string} url
 * @param {{ readonly fetch?: typeof globalThis.fetch, readonly timeoutMs?: number }} [options]
 * @returns {Promise<Uint8Array>}
 */
export const download = async (url, options = {}) => {
  // eslint-disable-next-line no-restricted-properties -- the one network use of the repo outside the trade transport: the pinned runtime from nodejs.org
  const fetch = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DOWNLOAD_TIMEOUT_MS;
  const signal = globalThis.AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) {
      throw new Refusal(`GET ${url} answered ${String(response.status)}`);
    }
    return new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    if (signal.aborted) {
      throw new Refusal(
        `GET ${url} timed out after ${String(timeoutMs)} ms. Fix: re-run, or pass --zip <local zip>`,
      );
    }
    throw error;
  }
};

/** The Windows bsdtar reads zip; a tar earlier on PATH (Git's GNU tar) does not. */
export const windowsTar = () =>
  // eslint-disable-next-line no-restricted-properties -- the script finds System32 once; Windows sets SystemRoot
  join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe');

/** node.exe and the licence the installer ships with it. @param {string} zip @param {string} dir */
const extractExe = (zip, dir) => {
  const names = ['node.exe', 'LICENSE'];
  const scratch = mkdtempSync(join(dir, '.extract-'));
  try {
    const result = spawnSync(
      windowsTar(),
      ['-xf', zip, '-C', scratch, ...names.map((name) => `${STEM}/${name}`)],
      {
        windowsHide: true,
        encoding: 'utf8',
      },
    );
    if (result.status !== 0) {
      throw new Refusal(
        `tar could not extract node.exe from ${zip}: ${result.stderr === '' ? String(result.error) : result.stderr}`,
      );
    }
    for (const name of names) {
      renameSync(join(scratch, STEM, name), join(dir, name));
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
};

/** @param {{ readonly dir: string, readonly zip: string | undefined }} options */
const fetchNode = async ({ dir, zip }) => {
  mkdirSync(dir, { recursive: true });
  const part = join(dir, `${ZIP_NAME}.part`);
  const final = join(dir, ZIP_NAME);
  if (zip === undefined) {
    writeFileSync(part, await download(ZIP_URL));
  } else {
    copyFileSync(zip, part);
  }
  const actual = sha256(readFileSync(part));
  if (actual !== ZIP_SHA256) {
    rmSync(part, { force: true });
    throw new Refusal(
      `${ZIP_NAME} sha256 mismatch: expected ${ZIP_SHA256}, got ${actual}. The partial file is deleted`,
    );
  }
  renameSync(part, final);
  try {
    rmSync(join(dir, 'node.exe'), { force: true });
    extractExe(final, dir);
  } finally {
    rmSync(final, { force: true });
  }
  try {
    return verifyExe(dir);
  } catch (error) {
    rmSync(join(dir, 'node.exe'), { force: true });
    throw error;
  }
};

/** @param {unknown} error */
const usage = (error) => {
  console.error(`fetch-node: ${error instanceof Error ? error.message : String(error)}`);
  return 2;
};

const main = async () => {
  /** @type {{ verify?: boolean | undefined, dir?: string | undefined, zip?: string | undefined }} */
  let values;
  try {
    ({ values } = parseArgs({
      options: { verify: { type: 'boolean' }, dir: { type: 'string' }, zip: { type: 'string' } },
    }));
  } catch (error) {
    return usage(error);
  }
  const dir = values.dir ?? DEFAULT_DIR;
  try {
    const exe = values.verify === true ? verifyExe(dir) : await fetchNode({ dir, zip: values.zip });
    console.log(`fetch-node: ${exe} sha256 ${pinnedExeHash()} ok`);
    return 0;
  } catch (error) {
    if (error instanceof Refusal) {
      console.error(`fetch-node: ${error.message}`);
      return 1;
    }
    throw error;
  }
};

// Imported (the timeout test), the module only exports; run as a script, it runs main.
// argv check, not import.meta.main: an older Node lacks it and would exit 0 doing nothing.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(await main());
}

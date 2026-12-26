// @layer e2e. S32 R2, R3, R4, R20, AC1, AC3, AC8 (the bundle scan): the build this run made holds exactly the expected manifest, no built file loads remote code or evaluates a string, the content bundle names no storage, pairing key or token header, the GGG API appears only as the tap's filter, in the worker and in the popup, which asks the league lists by it, and the loaded extension's id is EXTENSION_ID.
import { loadScaledMs, slotPerTest } from '@exile-workbench/config/testing';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { parseJsonText } from '@exile-workbench/contracts';
import { EXTENSION_ID } from '@exile-workbench/contracts/browser-ext';
import { describe, expect, it } from 'vitest';
import { TRADE_API_URLS } from '../../src/worker/tap.ts';
import { EXPECTED_MANIFEST } from '../expected-manifest.ts';
import { builtExtension } from '../harness/build.ts';
import { withExtension } from '../harness/launch.ts';

const TEST_MS = loadScaledMs(60_000);
const REMOTE_OR_EVAL = [
  /<script[^>]+src=["']https?:/u,
  /\beval\(/u,
  /\bnew Function\(/u,
  /importScripts\(\s*["'`]https?:/u,
  /<script(?![^>]*\bsrc=)[^>]*>\s*\S/u,
] as const;
const CONTENT_FORBIDDEN = [/\bstorage\./u, /ew\.pairing/u, /x-apt-token/u] as const;
const GGG_API = /pathofexile\.com\/api/gu;

const filesUnder = async (root: string): Promise<readonly { path: string; text: string }[]> => {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return Promise.all(
    entries
      .filter((e) => e.isFile())
      .map(async (e) => {
        const full = join(e.parentPath, e.name);
        return {
          path: relative(root, full).replaceAll('\\', '/'),
          text: await readFile(full, 'utf8'),
        };
      }),
  );
};

describe('built manifest', () => {
  slotPerTest();
  it(
    'the built manifest deep-equals expected-manifest.ts, no built file holds R3 patterns, content bundles hold no storage., ew.pairing or x-apt-token, and pathofexile.com/api appears only in the worker and the popup chunk',
    async () => {
      const dir = await builtExtension();
      const files = await filesUnder(dir);
      const manifest = parseJsonText(files.find((f) => f.path === 'manifest.json')?.text ?? '');
      expect(manifest).toEqual({ ok: true, value: EXPECTED_MANIFEST });

      const remote = files.flatMap((f) =>
        REMOTE_OR_EVAL.filter((p) => p.test(f.text)).map((p) => `${f.path} ${p.source}`),
      );
      expect(remote).toEqual([]);

      const content = files.filter((f) => f.path.startsWith('content-scripts/'));
      // Exactly the bundles the manifest's content scripts load (S33 adds pobb.in's).
      expect(new Set(content.map((f) => f.path))).toEqual(
        new Set(EXPECTED_MANIFEST.content_scripts.flatMap((script) => script.js)),
      );
      const leaks = content.flatMap((f) =>
        CONTENT_FORBIDDEN.filter((p) => p.test(f.text)).map((p) => `${f.path} ${p.source}`),
      );
      expect(leaks).toEqual([]);

      // The manifest's host permissions are R2's own; among the code, only the worker and the popup name the API.
      const api = files
        .filter((f) => f.path !== 'manifest.json')
        .map((f) => ({
          path: f.path.startsWith('chunks/popup-') ? 'chunks/popup.js' : f.path,
          count: [...f.text.matchAll(GGG_API)].length,
        }))
        .filter((f) => f.count > 0);
      // Each once per entry of the tap's url filter; the popup asks an unpaired user's league lists.
      expect(new Set(api)).toEqual(
        new Set([
          { path: 'background.js', count: TRADE_API_URLS.length },
          { path: 'chunks/popup.js', count: TRADE_API_URLS.length },
        ]),
      );
    },
    TEST_MS,
  );

  it(
    'chrome.runtime.id read in the popup page equals EXTENSION_ID',
    async () => {
      const extensionDir = await builtExtension();
      await withExtension({ extensionDir, hostMap: {} }, async ({ context, extensionId }) => {
        const popup = await context.newPage();
        await popup.goto(`chrome-extension://${extensionId}/popup.html`);
        expect(await popup.evaluate('chrome.runtime.id')).toBe(EXTENSION_ID);
        expect(extensionId).toBe(EXTENSION_ID);
      });
    },
    TEST_MS,
  );
});

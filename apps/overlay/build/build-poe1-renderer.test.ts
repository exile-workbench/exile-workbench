// @layer budget (one real build-overlay.mjs run, shared with the e2e files through their build lock). S24 R1, AC1:
// APT's renderer builds into main/dist/poe1 beside EE2's main/dist/poe2 in the same build call, and a failing APT
// renderer build exits 1 naming the step.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadScaledMs, testRunId } from '@exile-workbench/config/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUILD_MS, buildOverlay, e2ePaths } from '../test/e2e/overlay-app.ts';
import { parseRecord, RECORD_NAME } from '../../../scripts/build-inputs.mjs';
import { buildAptRenderer, exitCodeOf, RENDERER_DIRS } from './build-overlay.mjs';
import { embeddedRevision } from './start-check.mjs';

describe('APT renderer build', () => {
  const paths = e2ePaths();
  const planted = mkdtempSync(join(tmpdir(), 'ew-apt-renderer-'));
  let built: number | null = null;

  beforeAll(async () => {
    built = await buildOverlay(testRunId());
  }, loadScaledMs(BUILD_MS));
  afterAll(() => {
    rmSync(planted, { recursive: true, force: true });
  });

  it('one build call writes main/dist/poe1/index.html beside main/dist/poe2/index.html, and a planted renderer failure exits 1 naming apt renderer', async () => {
    expect(built).toBe(0);
    const dist = join(paths.repo, '.build', 'vendor', 'apt', 'main', 'dist');
    expect(existsSync(join(dist, RENDERER_DIRS.poe1, 'index.html'))).toBe(true);
    expect(existsSync(join(dist, RENDERER_DIRS.poe2, 'index.html'))).toBe(true);

    // Given a root whose APT renderer config throws: the build step fails as Vite reports it.
    mkdirSync(join(planted, 'apps', 'overlay', 'node_modules'), { recursive: true });
    const renderer = join(planted, '.build', 'vendor', 'apt', 'renderer');
    mkdirSync(renderer, { recursive: true });
    writeFileSync(
      join(renderer, 'tailwind.config.js'),
      "module.exports = { content: ['./src/**/*.vue'] }\n",
    );
    writeFileSync(
      join(renderer, 'vite.config.mts'),
      "throw new Error('planted renderer failure')\n",
    );

    const failure: unknown = await buildAptRenderer(planted, '.x{}', []).then(
      () => null,
      (error: unknown) => error,
    );

    // exitCodeOf prints 'build-overlay: <message>' to stderr and answers the script's exit code.
    expect(failure).toBeInstanceOf(Error);
    expect(failure instanceof Error ? failure.message : '').toBe(
      'the apt renderer build failed: planted renderer failure',
    );
    expect(exitCodeOf(failure)).toBe(1);
  });

  it('the build leaves beside main.js the record of what it read: both renderers, main and its scripts (S16 R47)', () => {
    const dist = join(paths.repo, '.build', 'vendor', 'apt', 'main', 'dist');
    const record = parseRecord(readFileSync(join(dist, RECORD_NAME), 'utf8'));

    expect(record?.revision).toBe(embeddedRevision(readFileSync(join(dist, 'main.js'), 'utf8')));
    expect(record?.inputs).toEqual(
      expect.arrayContaining([
        'apps/overlay/src/main/mount.ts',
        'apps/overlay/src/poe1-adapter/register.ts',
        'apps/overlay/src/poe2-panel/index.ts',
        'packages/game-data/build/supplement.ts',
        'packages/game-data/data/poe2/ee2-supplement-items.ndjson',
        'packages/game-data/data/poe2/ee2-supplement-stats.ndjson',
        'packages/price-panel/src/panel.css',
        'scripts/fetch-node.mjs',
      ]),
    );
    expect(record?.unread).toContain('apps/daemon');
  });

  it('the tray and window icons (main/dist/icon.ico, icon.png) and each renderer favicon (poe1/, poe2/ icon.ico, icon.png) are the brand icons of .build/brand', () => {
    expect(built).toBe(0);
    const brand = join(paths.repo, '.build', 'brand');
    const dist = join(paths.repo, '.build', 'vendor', 'apt', 'main', 'dist');
    const sha = (path: string): string =>
      createHash('sha256').update(readFileSync(path)).digest('hex');
    const expected = { ico: sha(join(brand, 'icon.ico')), png: sha(join(brand, 'icon.png')) };

    const shipped = ['', RENDERER_DIRS.poe1, RENDERER_DIRS.poe2].map((folder) => ({
      folder,
      ico: sha(join(dist, folder, 'icon.ico')),
      png: sha(join(dist, folder, 'icon.png')),
    }));

    expect(shipped).toEqual(
      ['', RENDERER_DIRS.poe1, RENDERER_DIRS.poe2].map((folder) => ({ folder, ...expected })),
    );
  });
});

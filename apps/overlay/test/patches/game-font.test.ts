// @layer module. S6 R56, AC66: both patched renderers take their Cyrillic letters from Philosopher (SIL OFL) and name Friz Quadrata nowhere in their font sheet. Real git applies the real patches, onto a temp folder that holds the sheet alone.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { runGit, tempFolders } from '../../build/fake-vendor.ts';
import { patchNames } from '../harness/patched-tree.ts';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SHEET = 'renderer/src/assets/font.css';

describe('the game font of the overlay', () => {
  const folders = tempFolders('ew-game-font-');
  afterEach(folders.removeAll);

  it.each(['apt', 'ee2'] as const)(
    '%s: Philosopher in place of Friz Quadrata, from a file the overlay has',
    (vendor) => {
      const tree = folders.make();
      mkdirSync(dirname(join(tree, SHEET)), { recursive: true });
      copyFileSync(join(ROOT, 'vendor', vendor, SHEET), join(tree, SHEET));
      runGit(tree, ['init', '-q']);
      const touching = patchNames(vendor)
        .map((name) => join(ROOT, 'patches', vendor, name))
        .filter((path) => readFileSync(path, 'utf8').includes(`b/${SHEET}`));
      for (const path of touching) {
        runGit(tree, ['apply', `--include=${SHEET}`, path]);
      }

      const css = readFileSync(join(tree, SHEET), 'utf8');
      expect(css).not.toMatch(/friz/iu);
      expect(css.match(/font-family: Fontin\w*, PhilosopherCyrillic;/gu)).toHaveLength(2);
      const font = /url\(["'](@fontsource\/[^"']+)["']\)/u.exec(css)?.[1] ?? '';
      const overlay = createRequire(join(ROOT, 'apps', 'overlay', 'package.json'));
      expect(existsSync(overlay.resolve(font))).toBe(true);
    },
    loadScaledMs(10_000),
  );
});

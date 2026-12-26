// @layer module. S6 R14 amendment (11.12.2026): every patches/ee2 file is classified daemon or overlay-only, a daemon
// patch touches no Vue file, and the EE2 core bundle's key moves with a daemon patch's bytes and not with an overlay one's.
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { coreKey } from './core-key.ts';
import { EE2_DAEMON_PATCHES, EE2_OVERLAY_ONLY_PATCHES } from './ee2-patches.ts';
import { patchesIn } from './patched-tree.ts';
import { SUPPLEMENT_FILES } from './supplement.ts';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const PATCHES = join(REPO, 'patches', 'ee2');

/** A repo holding only what coreKey reads: game-data's build/ and supplement, patches/ee2 and a vendor/ee2 git link at a fixed pin. */
const plantedRepo = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'ew-ee2-key-'));
  cpSync(
    join(REPO, 'packages', 'game-data', 'build'),
    join(root, 'packages', 'game-data', 'build'),
    {
      recursive: true,
    },
  );
  cpSync(PATCHES, join(root, 'patches', 'ee2'), { recursive: true });
  for (const file of Object.values(SUPPLEMENT_FILES)) {
    cpSync(join(REPO, file), join(root, file));
  }
  mkdirSync(join(root, 'vendor', 'ee2', 'git-dir'), { recursive: true });
  writeFileSync(join(root, 'vendor', 'ee2', '.git'), 'gitdir: git-dir\n');
  writeFileSync(join(root, 'vendor', 'ee2', 'git-dir', 'HEAD'), `${'a'.repeat(40)}\n`);
  return root;
};

describe('ee2 patches', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('every patches/ee2 file is in exactly one list, and a daemon patch touches no .vue file', () => {
    const daemon: readonly string[] = EE2_DAEMON_PATCHES;
    const overlay = Object.keys(EE2_OVERLAY_ONLY_PATCHES);
    expect(daemon.filter((name) => overlay.includes(name))).toEqual([]);
    expect([...daemon, ...overlay].toSorted((a, b) => (a < b ? -1 : 1))).toEqual(
      patchesIn(PATCHES),
    );
    const touched = daemon.flatMap((name) =>
      [...readFileSync(join(PATCHES, name), 'utf8').matchAll(/^diff --git a\/(\S+)/gmu)].map(
        (m) => m[1],
      ),
    );
    expect(touched).toEqual([
      'renderer/src/parser/calc-q20.ts',
      'renderer/src/web/price-check/filters/pseudo/item-property.ts',
      'renderer/src/parser/Parser.ts',
      'renderer/src/parser/stat-translations.ts',
    ]);
  });

  it('the core key changes when a daemon patch or the data supplement changes and stays when an overlay-only patch changes', () => {
    const root = plantedRepo();
    roots.push(root);
    const before = coreKey(root);
    appendFileSync(join(root, 'patches', 'ee2', '0010-league-follows-daemon.patch'), '\n');
    expect(coreKey(root)).toBe(before);
    appendFileSync(join(root, 'patches', 'ee2', '0012-item-property-rows.patch'), '\n');
    const patched = coreKey(root);
    expect(patched).not.toBe(before);
    appendFileSync(join(root, SUPPLEMENT_FILES.stats), '\n');
    expect(coreKey(root)).not.toBe(patched);
  });
});

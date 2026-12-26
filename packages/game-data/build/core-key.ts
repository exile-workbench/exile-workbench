// The EE2 core bundle's key (S6 R14, ADR-0010, its 11.12.2026 amendment): sha256 of the EE2 pin, the bundle script, the stub table, the data supplement and each daemon patch, so the bundle is rebuilt only when one of them changes.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EE2_DAEMON_PATCHES } from './ee2-patches.ts';
import { SUPPLEMENT_FILES } from './supplement.ts';

/** The EE2 imports the bundle replaces, by specifier, with the stub file under build/stubs/ that answers no value a fixture records. */
export const EE2_STUBS = {
  '@/web/background/TradeData': 'stubs/trade-data.ts',
  '@/web/background/IPC': 'stubs/ipc.ts',
  './Cache': 'stubs/cache.ts',
} as const;

/** The files whose bytes make the bundle, relative to packages/game-data/build/. */
const SCRIPT_FILES = [
  'bundle-ee2-core.ts',
  'ensure-bundle.ts',
  'bundle-files.ts',
  'inject-globals.ts',
  'core-key.ts',
  'ee2-patches.ts',
  'patched-tree.ts',
  'supplement.ts',
] as const;

/** The commit the vendor/ee2 checkout stands on: its HEAD, read from the submodule's git dir. */
export const ee2Pin = (repo: string): string => {
  const dotGit = join(repo, 'vendor', 'ee2', '.git');
  const gitDir = /^gitdir: (.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1]?.trim();
  if (gitDir === undefined) {
    throw new Error(`ee2 core key: ${dotGit} names no gitdir, run git submodule update --init`);
  }
  const head = readFileSync(resolve(repo, 'vendor', 'ee2', gitDir, 'HEAD'), 'utf8').trim();
  if (!/^[0-9a-f]{40}$/.test(head)) {
    throw new Error(`ee2 core key: vendor/ee2 HEAD is ${head}, not a detached pin`);
  }
  return head;
};

/** sha256 over the EE2 pin, the bundle script files, every stub file, the data supplement and each daemon patch's name and bytes, in a fixed order. */
export const coreKey = (repo: string): string => {
  const build = join(repo, 'packages', 'game-data', 'build');
  const hash = createHash('sha256').update(`ee2 ${ee2Pin(repo)}\n`);
  const files = [...SCRIPT_FILES, ...Object.values(EE2_STUBS)];
  for (const file of files) {
    hash.update(`${file}\n`).update(readFileSync(join(build, file)));
  }
  for (const file of Object.values(SUPPLEMENT_FILES)) {
    hash.update(`${file}\n`).update(readFileSync(join(repo, file)));
  }
  for (const patch of EE2_DAEMON_PATCHES) {
    hash.update(`patch ${patch}\n`).update(readFileSync(join(repo, 'patches', 'ee2', patch)));
  }
  return hash.digest('hex');
};

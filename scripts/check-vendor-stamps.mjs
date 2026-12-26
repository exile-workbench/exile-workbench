// Checks that each derived game-data file was generated from the checked-out vendor commits: every `_meta` stamp equals its submodule's HEAD (the vendor-repin runbook).
// Usage: node scripts/check-vendor-stamps.mjs [--root <dir>]. Exit 0 every stamp equals its pin, 1 a stamp differs (named with the generator that fixes it), 2 did not run.
import { existsSync, readFileSync, statSync } from 'node:fs';
import console from 'node:console';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';

const DEFAULT_ROOT = fileURLToPath(new URL('../', import.meta.url));
const POE2 = 'node scripts/gen-poe2-tiers.mjs';
const POE1 = 'node scripts/gen-poe1-tiers.mjs';

/** Each derived file, the `_meta` key that records each vendor's pin, and the command that rewrites it. */
export const DERIVED = Object.freeze([
  {
    file: 'packages/game-data/data/poe2/mod-tiers.json',
    stamps: { commit: 'pob2', ee2: 'ee2' },
    fix: POE2,
  },
  {
    file: 'packages/game-data/data/poe2/bases.json',
    stamps: { commit: 'pob2', ee2: 'ee2' },
    fix: POE2,
  },
  {
    file: 'packages/game-data/data/poe1/mod-weights.json',
    stamps: { commit: 'pob1', apt: 'apt' },
    fix: POE1,
  },
  { file: 'packages/game-data/data/poe1/bases.json', stamps: { commit: 'pob1' }, fix: POE1 },
  { file: 'packages/game-data/data/poe1/mod-affixes.json', stamps: { commit: 'pob1' }, fix: POE1 },
]);

class DidNotRun extends Error {}

/** A submodule checkout's detached HEAD, read from its git files as the generators read it. @param {string} dir */
const headOf = (dir) => {
  const dotGit = join(dir, '.git');
  if (!existsSync(dotGit)) {
    throw new DidNotRun(`${dir} is no checkout (git submodule update --init)`);
  }
  const gitDir = statSync(dotGit).isFile()
    ? resolve(
        dir,
        readFileSync(dotGit, 'utf8')
          .replace(/^gitdir:\s*/, '')
          .trim(),
      )
    : dotGit;
  const head = readFileSync(join(gitDir, 'HEAD'), 'utf8').trim();
  if (!/^[0-9a-f]{40}$/.test(head)) {
    throw new DidNotRun(`${dir} is not at a pinned commit (HEAD ${head})`);
  }
  return head;
};

/** The stamp `key` of a derived file's first-line `_meta`, or null. @param {string} text @param {string} key */
const stampOf = (text, key) => {
  // The generators write `_meta` alone on the first line; its `source` text holds braces, so no brace match.
  const first = text.slice(0, text.indexOf('\n'));
  const meta = first.startsWith('{"_meta":{') ? first : '';
  return new RegExp(`"${key}":"([0-9a-f]{40})"`).exec(meta)?.[1] ?? null;
};

/** Every stamp that differs from its vendor's checkout; `moved` stands in for checkouts (a test seam). @param {string} root @param {Readonly<Record<string, string>>} [moved] @returns {string[]} */
export const stampViolations = (root, moved = {}) => {
  /** @type {Map<string, string>} */ const pins = new Map(Object.entries(moved));
  const pinOf = (/** @type {string} */ vendor) => {
    const known = pins.get(vendor) ?? headOf(join(root, 'vendor', vendor));
    pins.set(vendor, known);
    return known;
  };
  return DERIVED.flatMap(({ file, stamps, fix }) => {
    const path = join(root, file);
    if (!existsSync(path)) {
      throw new DidNotRun(`${file} is missing: run ${fix}`);
    }
    const text = readFileSync(path, 'utf8');
    return Object.entries(stamps).flatMap(([key, vendor]) => {
      const pin = pinOf(vendor);
      const stamp = stampOf(text, key);
      return stamp === pin
        ? []
        : [
            `${file}: _meta.${key} ${String(stamp)} is not the vendor/${vendor} pin ${pin}, run ${fix}`,
          ];
    });
  });
};

const main = () => {
  try {
    const { values } = parseArgs({ options: { root: { type: 'string' } } });
    const found = stampViolations(resolve(values.root ?? DEFAULT_ROOT));
    for (const line of found) {
      console.error(`check-vendor-stamps: ${line}`);
    }
    if (found.length === 0) {
      console.log('check-vendor-stamps: every derived file carries the checked-out vendor commits');
    }
    return found.length === 0 ? 0 : 1;
  } catch (error) {
    if (error instanceof DidNotRun || error instanceof TypeError) {
      console.error(`check-vendor-stamps: did not run: ${error.message}`);
      return 2;
    }
    throw error;
  }
};

if (fileURLToPath(import.meta.url) === resolve(process.argv[1] ?? '')) {
  process.exitCode = main();
}

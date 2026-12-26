// Writes parts/<part>/pnpm-lock.yaml anew from this tree's own lockfile, so that a part installs the versions this tree does. Run it after a version moved.
// Usage: node scripts/parts/relock.mjs <part>. It reads the files git tracks, changes included; add a new file first. Exit 0 written, 2 did not run.
import console from 'node:console';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { git, messageOf, print, tailOf } from '../gate.mjs';
import { assemble, readPart, withTemp } from './assemble.mjs';
import { partFolder } from './list.mjs';
import { realPnpm } from './checks.mjs';

const LOCK = 'pnpm-lock.yaml';

/** @param {string} root @param {string} part */
const relock = async (root, part) => {
  const lock = join(root, partFolder(part), LOCK);
  // A commit object of the tracked files as they are now; no branch, index or file moves. Empty = nothing changed.
  const now = (await git(root, ['stash', 'create'])).trim();
  await withTemp(async (work) => {
    const out = join(work, 'part');
    mkdirSync(out);
    const source = { root, part, at: now === '' ? 'HEAD' : now };
    await assemble(source, await readPart(source), { work, out });
    writeFileSync(join(out, LOCK), readFileSync(join(root, LOCK)));
    const r = await realPnpm(['install', '--lockfile-only', '--no-frozen-lockfile'], out);
    if (r.error !== undefined || r.code !== 0) {
      throw new Error(tailOf(r).join('\n'));
    }
    copyFileSync(join(out, LOCK), lock);
  });
  print(`relock: ${partFolder(part)}/${LOCK} written`);
};

try {
  const [part, ...rest] = process.argv.slice(2);
  if (part === undefined || rest.length > 0) {
    throw new Error('usage: relock.mjs <part>');
  }
  await relock(fileURLToPath(new URL('../../', import.meta.url)), part);
} catch (error) {
  console.error(`relock: DID NOT RUN: ${messageOf(error)}`);
  process.exitCode = 2;
}

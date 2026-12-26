// Writes THIRD_PARTY.md, the list of every third-party part of the product with its licence and link (S38 R26), from the installed packages, the cargo workspace, vendor/ and scripts/pack/parts.mjs.
// Usage: node scripts/third-party.mjs [--check]. Exit 0 written or current, 1 stale or a part is named nowhere, 2 did not run.
import console from 'node:console';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';
import { machineCargo } from './cargo-legs.mjs';
import { git } from './gate.mjs';
import { thirdPartyText } from './pack/third-party.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const FILE = join(ROOT, 'THIRD_PARTY.md');

const main = async () => {
  const { values } = parseArgs({ options: { check: { type: 'boolean' } } });
  const cargo = machineCargo();
  if (!cargo.ok) {
    console.error(`third-party: did not run: ${cargo.why}`);
    return 2;
  }
  const files = (await git(ROOT, ['ls-files', '-z'])).split('\0');
  const text = thirdPartyText({ root: ROOT, cargo: cargo.path, files });
  if (values.check !== true) {
    writeFileSync(FILE, text);
    return 0;
  }
  if (existsSync(FILE) && readFileSync(FILE, 'utf8') === text) {
    return 0;
  }
  console.error('third-party: THIRD_PARTY.md is stale. Fix: node scripts/third-party.mjs');
  return 1;
};

try {
  process.exitCode = await main();
} catch (error) {
  const usage = error instanceof TypeError && 'code' in error;
  console.error(`third-party: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = usage ? 2 : 1;
}

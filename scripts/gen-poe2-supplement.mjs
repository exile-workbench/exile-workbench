// Writes the PoE2 data supplement (S6 R14, amended 13.12.2026): EE2-shaped rows for the items and stats the trade site knows and the pinned vendor/ee2 tables lack, from its recorded inputs in scripts/data/poe2-supplement-sources.json, so a build needs no network.
// Usage: node scripts/gen-poe2-supplement.mjs [--check] [--root <dir>] [--out <dir>]; --record <dir> re-records the inputs from the RAW files saved there (their origins: the poe2-supplement notes). After a vendor/ee2 bump run it plain: rows EE2 caught up on drop out.
// Exit 0 written, equal or recorded, 1 a differing file (named), 2 did not run (an input missing).
import console from 'node:console';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';

import { jsonOf } from '../packages/game-data/build/supplement.ts';
import { keptRows, ndjson } from './lib/poe2-supplement.mjs';
import { answeredIds, readEe2, recordOf, recordText } from './lib/poe2-supplement-record.mjs';

/** @typedef {import('./lib/poe2-supplement.mjs').Recorded} Recorded */
/** @typedef {import('./lib/poe2-supplement-record.mjs').Raw} Raw */

const DEFAULT_ROOT = fileURLToPath(new URL('../', import.meta.url));
const OUT_DIR = 'packages/game-data/data/poe2';
const SOURCES = 'scripts/data/poe2-supplement-sources.json';
const EE2_DATA = 'vendor/ee2/renderer/public/data/en';
const GENERATOR = 'scripts/gen-poe2-supplement.mjs';
const RAW = Object.freeze({
  items: 'ggg-items.json',
  stats: 'ggg-stats.json',
  bases: 'repoe-base-items.json',
  classes: 'repoe-item-classes.json',
  lua: 'pob2-stat-descriptions.lua',
});

/** Whose data each raw file is, for the provenance file. */
const ORIGINS = Object.freeze({
  [RAW.items]: 'the trade2 site, data/items (Grinding Gear Games), saved 24.12.2026',
  [RAW.stats]: 'the trade2 site, data/stats (Grinding Gear Games), saved 24.12.2026',
  [RAW.bases]: 'RePoE fork, PoE2 export 1.0.1.2.2 (exporter: MIT, Copyright (c) 2016 brather1ng)',
  [RAW.classes]: 'RePoE fork, PoE2 export 1.0.1.2.2 (exporter: MIT, Copyright (c) 2016 brather1ng)',
  [RAW.lua]: 'Path of Building PoE2 01b8050f8 (MIT, Copyright (c) 2016 David Gowor)',
});

class DidNotRun extends Error {}

/** @param {string} path */
const mustRead = (path) => {
  if (!existsSync(path)) {
    throw new DidNotRun(`${path} is missing`);
  }
  return readFileSync(path, 'utf8');
};
/** @param {string} text */
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
/** @param {string} root */
const ee2Of = (root) =>
  readEe2({
    items: mustRead(join(root, EE2_DATA, 'items.ndjson')),
    stats: mustRead(join(root, EE2_DATA, 'stats.ndjson')),
  });

/** @param {{ root: string, from: string }} command */
const record = ({ root, from }) => {
  /** @type {Record<string, string>} */ const texts = Object.fromEntries(
    Object.entries(RAW).map(([key, name]) => [key, mustRead(join(from, name))]),
  );
  const raw = /** @type {Raw} */ (
    Object.fromEntries(
      Object.entries(texts).map(([key, text]) => [key, key === 'lua' ? text : jsonOf(text)]),
    )
  );
  const recorded = recordOf(raw, ee2Of(root));
  /** @type {Record<string, string>} */ const sums = Object.fromEntries(
    Object.entries(RAW).map(([key, name]) => [name, sha256(texts[key] ?? '')]),
  );
  mkdirSync(dirname(join(root, SOURCES)), { recursive: true });
  writeFileSync(
    join(root, SOURCES),
    recordText({ _meta: { generator: GENERATOR, raw: sums }, ...recorded }),
  );
  console.log(
    `gen-poe2-supplement: recorded ${String(recorded.uniques.length)} uniques, ${String(recorded.bases.length)} bases, ${String(recorded.stats.length)} stat ids`,
  );
  return 0;
};

/** @param {readonly { name: string, why: string }[]} skipped */
const byReason = (skipped) =>
  Object.fromEntries(
    [...new Set(skipped.map((s) => s.why))].map((why) => [
      why,
      skipped.filter((s) => s.why === why).map((s) => s.name),
    ]),
  );

/** The three files' texts and the counts. @param {string} root */
const buildFiles = (root) => {
  const sources = mustRead(join(root, SOURCES));
  const recorded = /** @type {Recorded} */ (jsonOf(sources));
  const { items, stats, merged, skipped } = keptRows(recorded, ee2Of(root));
  // What the merged table answers, not what a row names: an option text EE2 holds under another value stays EE2's.
  const answered = answeredIds(readEe2({ items: '', stats: merged }));
  const added = recorded.stats.filter(([id]) => answered.has(id));
  const named = new Set(skipped.map((s) => s.name));
  const unanswered = recorded.stats
    .filter(([id]) => !answered.has(id))
    .map(([id, text]) => `${id} ${text}`)
    .filter((name) => !named.has(name))
    .map((name) => ({ name, why: 'a text EE2 holds under another value' }));
  const uniques = items.filter((r) => r.namespace === 'UNIQUE').length;
  const counts = {
    missing: {
      uniques: recorded.uniques.length,
      bases: recorded.bases.length,
      statIds: recorded.stats.length,
    },
    added: {
      uniques,
      bases: items.length - uniques,
      statIds: added.length,
      statLines: stats.length,
    },
    skipped: byReason([...skipped, ...unanswered]),
  };
  const meta = {
    generator: GENERATOR,
    sources: { file: SOURCES, sha256: sha256(sources), origins: ORIGINS },
  };
  return {
    counts,
    files: {
      'ee2-supplement-items.ndjson': ndjson(items),
      'ee2-supplement-stats.ndjson': ndjson(stats),
      'ee2-supplement.provenance.json': `${JSON.stringify({ ...meta, ...counts }, null, 2)}\n`,
    },
  };
};

/** @param {{ check: boolean, root: string, out: string }} command */
const build = ({ check, root, out }) => {
  const { files, counts } = buildFiles(root);
  if (check) {
    const differ = Object.entries(files).filter(([n, text]) => mustRead(join(out, n)) !== text);
    for (const [name] of differ) {
      console.error(
        `gen-poe2-supplement: ${join(out, name)} differs from a rebuild (a hand edit, or vendor/ee2 moved): node ${GENERATOR}`,
      );
    }
    return differ.length === 0 ? 0 : 1;
  }
  mkdirSync(out, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(out, name), text);
  }
  console.log(
    `gen-poe2-supplement: missing ${JSON.stringify(counts.missing)}, added ${JSON.stringify(counts.added)}`,
  );
  for (const [why, names] of Object.entries(counts.skipped)) {
    console.log(`gen-poe2-supplement: skipped ${String(names.length)}: ${why}`);
  }
  return 0;
};

const main = () => {
  try {
    const { values } = parseArgs({
      options: {
        check: { type: 'boolean', default: false },
        record: { type: 'string' },
        root: { type: 'string' },
        out: { type: 'string' },
      },
    });
    const root = resolve(values.root ?? DEFAULT_ROOT);
    return values.record === undefined
      ? build({ check: values.check, root, out: resolve(root, values.out ?? OUT_DIR) })
      : record({ root, from: resolve(values.record) });
  } catch (error) {
    if (error instanceof DidNotRun) {
      console.error(`gen-poe2-supplement: did not run: ${error.message}`);
      return 2;
    }
    throw error;
  }
};

process.exitCode = main();

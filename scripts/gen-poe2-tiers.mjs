// Writes packages/game-data/data/poe2/mod-tiers.json and bases.json from the pinned vendor/pob2 tree and EE2's en stats/items ndjson (S6 R21, AC19); --check rebuilds both and compares bytes.
// Usage: node scripts/gen-poe2-tiers.mjs [--check] [--root <dir>] [--out <dir>]. Exit 0 written or equal, 1 a defect or a differing file (named), 2 did not run (an input or a committed file missing).
// Port of the old pricer's build-poe2-mod-tiers.mjs and build-poe2-bases.mjs, same bytes after `_meta`; the layout: the poe2-mod-tiers notes.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import console from 'node:console';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';

import { BASE_KEYS, readBasesFile, readModFile } from './lib/poe2-lua.mjs';
const DEFAULT_ROOT = fileURLToPath(new URL('../', import.meta.url));
const OUT_DIR = 'packages/game-data/data/poe2';
const POB2 = 'vendor/pob2';
const EE2_DATA = 'vendor/ee2/renderer/public/data/en';
const GENERATOR = 'scripts/gen-poe2-tiers.mjs';

/** PoB2's prefix / suffix tables and its corruption implicits, each with the fewest rows a healthy file parses to. */
const MOD_SOURCES = Object.freeze(
  /** @type {const} */ ([
    ['ModItem', 1500],
    ['ModJewel', 200],
    ['ModCharm', 30],
    ['ModFlask', 40],
    ['ModVeiled', 150],
    ['ModCorrupted', 100],
  ]),
);
const LEAST_BASES = 1500;

class DidNotRun extends Error {}

/** @param {string} text */
const lf = (text) => text.replace(/\r\n/g, '\n');
/** @param {string} text */
// eslint-disable-next-line no-restricted-properties -- generator input: the EE2 ndjson the pinned submodule holds
const parseJsonLine = (text) => /** @type {unknown} */ (JSON.parse(text));
/** @param {unknown} v @returns {Record<string, unknown>} */
const rec = (v) =>
  typeof v === 'object' && v !== null ? /** @type {Record<string, unknown>} */ (v) : {};
/** @param {string} a @param {string} b */
const byNumber = (a, b) => Number(a) - Number(b);
/** @param {string} a @param {string} b */
const ordinal = (a, b) => (a < b ? -1 : Number(a > b));

// ------------------------------------------------------------------ mod-tiers.json

/** Every stat hash trade2 names: PoB2's TradeSiteStats.lua dump and EE2's stats.ndjson. @param {string} lua @param {string} ndjson */
const tradedHashes = (lua, ndjson) => {
  const hashes = new Set(
    [...lua.matchAll(/\["id"\] = "[a-z]+\.stat_(\d+)/g)].map((m) => m[1] ?? ''),
  );
  for (const line of lf(ndjson)
    .split('\n')
    .filter((l) => l.length > 0)) {
    const sog = rec(parseJsonLine(line));
    const stats = Array.isArray(sog['stats']) ? sog['stats'] : [sog];
    const ids = stats.flatMap((s) => Object.values(rec(rec(rec(s)['trade'])['ids'])).flat());
    for (const m of ids.map((id) => /^[a-z]+\.stat_(\d+)/.exec(String(id)))) {
      hashes.add(m?.[1] ?? '');
    }
  }
  return hashes;
};

/** Per hash, the indexes of the rows carrying it, highest level first. @param {unknown[][]} rows @param {Set<string>} traded @param {Set<string>} untraded */
const indexOf = (rows, traded, untraded) => {
  /** @type {Map<string, number[]>} */ const index = new Map();
  rows.forEach((row, i) => {
    for (const [hash, texts] of /** @type {[string, string[]][]} */ (row[9])) {
      if (texts.length > 0 && !traded.has(hash)) {
        untraded.add(hash);
      } else if (texts.length > 0) {
        index.set(hash, [...new Set([...(index.get(hash) ?? []), i])]);
      }
    }
  });
  // Highest level first, file order within a level.
  const rank = (/** @type {number} */ i) => -Number(rows[i]?.[4]) * rows.length + i;
  for (const list of index.values()) {
    list.sort((a, b) => rank(a) - rank(b));
  }
  return Object.fromEntries([...index].sort(([a], [b]) => byNumber(a, b)));
};

/** @param {unknown[][]} rows @param {number} hashes */
const modCounts = (rows, hashes) => ({
  rows: rows.length,
  untyped: rows.filter((r) => r[1] === '?').length,
  norolls: rows.filter((r) => r[12] === 0).length,
  hashes,
});

/** @typedef {{ pob2: string, ee2: string, mods: Record<string, string>, tradeSiteStats: string, dataLua: string, bases: Record<string, string>, stats: string, items: string }} Inputs */

/** @param {Inputs} inputs */
const buildModTiers = (inputs) => {
  const traded = tradedHashes(inputs.tradeSiteStats, inputs.stats);
  /** @type {string[]} */ const errors = [];
  /** @type {Set<string>} */ const untraded = new Set();
  /** @type {[string, unknown[][], Record<string, number[]>][]} */ const tables = [];
  for (const [source, least] of MOD_SOURCES) {
    const read = readModFile(inputs.mods[source] ?? '', source);
    errors.push(...read.errors);
    if (read.rows.length < least) {
      errors.push(
        `${source}.lua: only ${String(read.rows.length)} rows, expected at least ${String(least)}`,
      );
    }
    tables.push([source, read.rows, indexOf(read.rows, traded, untraded)]);
  }
  const values = tables.flatMap(([, rows]) => rows.flatMap((r) => /** @type {number[]} */ (r[6])));
  const meta = {
    source: `PathOfBuilding-PoE2 src/Data/{${MOD_SOURCES.map(([s]) => s).join(',')},TradeSiteStats}.lua + Exiled Exchange 2 en/stats.ndjson`,
    commit: inputs.pob2,
    ee2: inputs.ee2,
    generator: GENERATOR,
    weights: values.some((v) => v > 1) ? 'weights' : 'flags',
    counts: Object.fromEntries(
      tables.map(([s, rows, idx]) => [s, modCounts(rows, Object.keys(idx).length)]),
    ),
  };
  const mods = tables.map(
    ([s, rows]) => `${JSON.stringify(s)}:[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]`,
  );
  const stats = tables.map(([s, , idx]) => `${JSON.stringify(s)}:${JSON.stringify(idx)}`);
  const list = JSON.stringify([...untraded].sort(byNumber));
  const text = `{"_meta":${JSON.stringify(meta)},\n"mods":{\n${mods.join(',\n')}\n},\n"stats":{\n${stats.join(',\n')}\n},\n"untraded":${list}\n}\n`;
  return { text, errors };
};

// ------------------------------------------------------------------ bases.json

/** EE2's ITEM rows -> refName -> craftable.category (the first row of a name). @param {string} ndjson */
const eeCategories = (ndjson) => {
  /** @type {Map<string, string>} */ const out = new Map();
  for (const line of lf(ndjson)
    .split('\n')
    .filter((l) => l.trim().length > 0)) {
    const r = rec(parseJsonLine(line));
    const category = rec(r['craftable'])['category'];
    const name = String(r['refName']);
    if (r['namespace'] === 'ITEM' && typeof category === 'string' && !out.has(name)) {
      out.set(name, category);
    }
  }
  return out;
};

/** PoB2's own label of a base name (`name:gsub(" %(.+%)","")`). @param {unknown} name */
const labelOf = (name) => String(name).replace(/ \(.+\)/, '');

/** PoB2's itemTypes, in load order, read from their Bases files. @param {Inputs} inputs */
const readBases = (inputs) => {
  const list = /local itemTypes = \{([^}]*)\}/.exec(lf(inputs.dataLua))?.[1] ?? '';
  const itemTypes = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? '');
  /** @type {string[]} */
  const errors =
    itemTypes.length > 0 ? [] : ['Modules/Data.lua: no "local itemTypes = { ... }" list'];
  /** @type {Record<string, unknown>[]} */ const rows = [];
  for (const type of itemTypes) {
    const lua = inputs.bases[type];
    const read =
      lua === undefined
        ? { rows: [], errors: [`${type}.lua: PoB2 loads it, the tree has no such file`] }
        : readBasesFile(lua, type);
    errors.push(
      ...read.errors,
      ...(read.rows.length + read.errors.length > 0 ? [] : [`${type}.lua: no entry read`]),
    );
    rows.push(...read.rows);
  }
  if (rows.length < LEAST_BASES) {
    errors.push(`only ${String(rows.length)} bases, expected at least ${String(LEAST_BASES)}`);
  }
  return { itemTypes, rows, errors };
};

/** @param {Inputs} inputs */
const buildBases = (inputs) => {
  const { itemTypes, rows, errors } = readBases(inputs);
  const cats = eeCategories(inputs.items);
  const last = new Map(rows.map((r, i) => [String(r['name']), i]));
  /** @type {(Record<string, unknown> & { shadowed: boolean, category: string | null })[]} */
  const bases = rows.map((r, i) => ({
    ...r,
    shadowed: last.get(String(r['name'])) !== i,
    category: cats.get(String(r['name'])) ?? cats.get(labelOf(r['name'])) ?? null,
  }));
  const covered = new Set(bases.map((r) => r.category).filter((c) => c !== null));
  const known = new Set(bases.flatMap((r) => [String(r['name']), labelOf(r['name'])]));
  const eeOnly = [...cats]
    .filter(([name, cat]) => covered.has(cat) && !known.has(name))
    .map(([name]) => name);
  const counts = {
    rows: bases.length,
    names: last.size,
    shadowed: bases.filter((r) => r.shadowed).length,
    hidden: bases.filter((r) => r['hidden'] === true).length,
    categorised: bases.filter((r) => r.category !== null).length,
    eeOnly: eeOnly.length,
  };
  const meta = {
    source:
      'PathOfBuilding-PoE2 src/Data/Bases/*.lua in src/Modules/Data.lua itemTypes order + Exiled Exchange 2 en/items.ndjson',
    commit: inputs.pob2,
    ee2: inputs.ee2,
    generator: GENERATOR,
    files: itemTypes,
    unloaded: Object.keys(inputs.bases)
      .filter((f) => !itemTypes.includes(f))
      .sort(ordinal),
    counts,
  };
  const lines = bases.map((r) =>
    JSON.stringify(Object.fromEntries(BASE_KEYS.map((k) => [k, rec(r)[k]]))),
  );
  const text = `{"_meta":${JSON.stringify(meta)},\n"bases":[\n${lines.join(',\n')}\n],\n"eeOnly":${JSON.stringify(eeOnly.toSorted(ordinal))}\n}\n`;
  return { text, errors };
};

// ------------------------------------------------------------------ CLI

/** The checkout's detached HEAD, read from its git files. @param {string} dir */
const pinOf = (dir) => {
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

/** @param {string} path */
const mustRead = (path) => {
  if (!existsSync(path)) {
    throw new DidNotRun(`${path} is missing`);
  }
  return readFileSync(path, 'utf8');
};

/** @param {string} dir */
const luaFiles = (dir) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.lua'))
        .map((f) => /** @type {const} */ ([f.slice(0, -4), readFileSync(join(dir, f), 'utf8')]))
    : [];

/** @param {string} root @returns {Inputs} */
const readInputs = (root) => {
  const data = join(root, POB2, 'src', 'Data');
  return {
    pob2: pinOf(join(root, POB2)),
    ee2: pinOf(join(root, 'vendor', 'ee2')),
    mods: Object.fromEntries(MOD_SOURCES.map(([s]) => [s, mustRead(join(data, `${s}.lua`))])),
    tradeSiteStats: mustRead(join(data, 'TradeSiteStats.lua')),
    dataLua: mustRead(join(root, POB2, 'src', 'Modules', 'Data.lua')),
    bases: Object.fromEntries(luaFiles(join(data, 'Bases'))),
    stats: mustRead(join(root, EE2_DATA, 'stats.ndjson')),
    items: mustRead(join(root, EE2_DATA, 'items.ndjson')),
  };
};

/** @param {{ check: boolean, root: string, out: string }} command */
const run = ({ check, root, out }) => {
  const inputs = readInputs(root);
  const built = [
    { path: join(out, 'mod-tiers.json'), ...buildModTiers(inputs) },
    { path: join(out, 'bases.json'), ...buildBases(inputs) },
  ];
  const errors = built.flatMap((b) => b.errors);
  if (errors.length > 0) {
    console.error(
      `gen-poe2-tiers: ${String(errors.length)} defect(s) in the PoB2 tables, nothing written:\n  ${errors.slice(0, 40).join('\n  ')}`,
    );
    return 1;
  }
  if (!check) {
    mkdirSync(out, { recursive: true });
    built.forEach((f) => {
      writeFileSync(f.path, f.text);
    });
    console.log(`gen-poe2-tiers: wrote ${built.map((f) => f.path).join(', ')}`);
    return 0;
  }
  const differ = built.filter((f) => mustRead(f.path) !== f.text).map((f) => f.path);
  for (const path of differ) {
    console.error(
      `gen-poe2-tiers: ${path} differs from a rebuild of the pinned trees (a hand edit, or a pin moved): node ${GENERATOR}`,
    );
  }
  if (differ.length === 0) {
    console.log(`gen-poe2-tiers: ${built.map((f) => f.path).join(', ')} equal a rebuild`);
  }
  return differ.length === 0 ? 0 : 1;
};

const main = () => {
  try {
    const { values } = parseArgs({
      options: {
        check: { type: 'boolean', default: false },
        root: { type: 'string' },
        out: { type: 'string' },
      },
    });
    const root = resolve(values.root ?? DEFAULT_ROOT);
    return run({ check: values.check, root, out: resolve(root, values.out ?? OUT_DIR) });
  } catch (error) {
    if (error instanceof DidNotRun) {
      console.error(`gen-poe2-tiers: did not run: ${error.message}`);
      return 2;
    }
    throw error;
  }
};

process.exitCode = main();

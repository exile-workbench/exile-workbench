// Release-day update of one vendored upstream: fetches the upstream's policy branch, reports what moved, moves the pin through vendor-sync.mjs, regenerates the derived data, runs every check and prints what changed in the game data.
// Usage: node scripts/vendor-update.mjs <ee2|pob2|apt|pob1> [<commit>] [--root <dir>]. Exit 0 pinned, regenerated and checked; 1 a patch, a generator or a check failed (named); 2 did not run.
// After a move of ee2 the recorded answers of the PoE2 corpus are written anew by rebase-poe2-corpus.mjs.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import console from 'node:console';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';
import { DERIVED } from './check-vendor-stamps.mjs';

const DEFAULT_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SCRIPTS = fileURLToPath(new URL('./', import.meta.url));

// The parser and data an EE2 or APT tree feeds our searches from (its data files, the parser, the filter and query
// builders: 0b6b65cb moved a flask's rarity through parser/meta.ts), and what the tier generators read of a PoB tree.
const READER_WIDE = Object.freeze([
  'renderer/public/data',
  'renderer/src/parser',
  'renderer/src/web/price-check/filters',
  'renderer/src/web/price-check/trade',
]);
const POB_WIDE = Object.freeze(['src/Data', 'src/Modules/Data.lua']);

/** Per upstream: its pin policy branch, the generator that reads it, its game-data folder and the wider parser/data set. */
export const UPSTREAMS = Object.freeze({
  ee2: {
    branch: 'dev',
    generator: 'gen-poe2-tiers.mjs',
    data: 'renderer/public/data/en',
    wide: READER_WIDE,
  },
  pob2: {
    branch: 'ew', // our fork's (apps/overlay/VENDOR.md, "The fork of Path of Building 2")
    generator: 'gen-poe2-tiers.mjs',
    data: 'src/Data',
    wide: POB_WIDE,
  },
  apt: {
    branch: 'master',
    generator: 'gen-poe1-tiers.mjs',
    data: 'renderer/public/data/en',
    wide: READER_WIDE,
  },
  pob1: {
    branch: 'dev',
    generator: 'gen-poe1-tiers.mjs',
    data: 'src/Data',
    wide: POB_WIDE,
  },
});

/** The derived files that stamp a vendor's pin, from check-vendor-stamps' table: the files its move regenerates. @param {string} vendor */
export const derivedOf = (vendor) =>
  DERIVED.filter((d) => Object.values(d.stamps).includes(vendor)).map((d) => d.file);

class DidNotRun extends Error {}
class Failed extends Error {}

// Release day fetches over the network; every other step is local. A hung step ends as did-not-run.
const FETCH_TIMEOUT_MS = 180_000;
const GIT_TIMEOUT_MS = 60_000;
const STEP_TIMEOUT_MS = 300_000;

/** @param {readonly string[]} args @param {string} cwd */
const git = (args, cwd) => {
  // A stats.ndjson is several MB, past spawnSync's 1 MB default buffer.
  const out = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 2 ** 28,
    timeout: args[0] === 'fetch' ? FETCH_TIMEOUT_MS : GIT_TIMEOUT_MS,
  });
  if (out.error !== undefined || out.status !== 0) {
    throw new DidNotRun(`git ${args.join(' ')} failed: ${out.error?.message ?? out.stderr.trim()}`);
  }
  return out.stdout.trim();
};

/** @param {string} script @param {readonly string[]} args @param {string} root */
const node = (script, args, root) => {
  const out = spawnSync(process.execPath, [join(SCRIPTS, script), ...args, '--root', root], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: STEP_TIMEOUT_MS,
  });
  if (out.error !== undefined) {
    throw new DidNotRun(`${script} did not start or end: ${out.error.message}`);
  }
  process.stdout.write(out.stdout);
  process.stderr.write(out.stderr);
  return out.status ?? 2;
};

// ------------------------------------------------------------------ what changed in the data

/** A derived or ndjson line's key: a mod row `["id"`, a base `{"name":..,"file":..`, a keyed line `"key":`, an item record by namespace and refName. @param {string} line */
export const keyOf = (line) => {
  const row = /^\["((?:[^"\\]|\\.)*)"/.exec(line);
  if (row !== null) {
    return row[1] ?? '';
  }
  const name = /"name":\s*"((?:[^"\\]|\\.)*)"/.exec(line)?.[1];
  const file = /"file":\s*"([^"]*)"/.exec(line)?.[1];
  const ref = /"refName":\s*"((?:[^"\\]|\\.)*)"/.exec(line)?.[1];
  const ns = /"namespace":\s*"([^"]*)"/.exec(line)?.[1];
  if (ns !== undefined) {
    return `${ns}::${ref ?? name ?? ''}`;
  }
  if (name !== undefined && line.startsWith('{"name"')) {
    return `${file ?? ''}/${name}`;
  }
  return /^"((?:[^"\\]|\\.)*)":/.exec(line)?.[1] ?? null;
};

/** Keyed lines of a text (a repeated key gets `#n`), `_meta` lines left out. @param {string} text */
const keyed = (text) => {
  /** @type {Map<string, string>} */ const map = new Map();
  for (const raw of text.split('\n')) {
    const line = raw.replace(/,$/, '');
    const key = line.startsWith('{"_meta"') ? null : keyOf(line);
    if (key === null) {
      continue;
    }
    let n = 1;
    while (map.has(n === 1 ? key : `${key}#${String(n)}`)) {
      n += 1;
    }
    map.set(n === 1 ? key : `${key}#${String(n)}`, line);
  }
  return map;
};

/** Added, removed and changed keys between two texts. @param {string} before @param {string} after */
export const keyedDiff = (before, after) => {
  const a = keyed(before);
  const b = keyed(after);
  return {
    added: [...b.keys()].filter((k) => !a.has(k)),
    removed: [...a.keys()].filter((k) => !b.has(k)),
    changed: [...b.keys()].filter((k) => a.has(k) && a.get(k) !== b.get(k)),
  };
};

/** Every trade id a stats.ndjson text names. @param {string} text */
const tradeIds = (text) =>
  new Set(
    text
      .split('\n')
      .flatMap((line) => [
        ...line.slice(Math.max(0, line.indexOf('"trade"'))).matchAll(/"([a-z_]+\.\w+)"/g),
      ])
      .map((m) => m[1] ?? ''),
  );

/** Trade ids gone and new between two stats.ndjson texts. @param {string} before @param {string} after */
export const tradeIdDiff = (before, after) => {
  const a = tradeIds(before);
  const b = tradeIds(after);
  return { added: [...b].filter((id) => !a.has(id)), removed: [...a].filter((id) => !b.has(id)) };
};

/** One summary line: counts and up to three examples each. @param {string} what @param {{ added: string[], removed: string[], changed?: string[] }} d */
export const summaryLine = (what, d) => {
  const examples = (/** @type {string[]} */ keys) =>
    keys.length === 0 ? '' : ` (${keys.slice(0, 3).join(', ')})`;
  const part = (/** @type {string} */ label, /** @type {string[] | undefined} */ keys) =>
    keys === undefined ? [] : [`${label} ${String(keys.length)}${examples(keys)}`];
  const parts = [
    ...part('added', d.added),
    ...part('removed', d.removed),
    ...part('changed', d.changed),
  ];
  return `${what}: ${parts.join('; ')}`;
};

// ------------------------------------------------------------------ the run

/** @param {string} path */
const readOr = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '');

/**
 * What moved in the data: the game-data folder's files, else every parser/data file of the wide set, so the report
 * never says nothing moved when something did. @param {string} data @param {string[]} touched @param {string[]} touchedWide
 */
export const dataReport = (data, touched, touchedWide) => {
  if (touched.length > 0) {
    return `${String(touched.length)} game-data files moved under ${data}: ${touched.slice(0, 6).join(', ')}`;
  }
  return touchedWide.length === 0
    ? `game data under ${data} unchanged; no parser/data file changed elsewhere: no data update yet, repeat later`
    : `game data under ${data} unchanged; ${String(touchedWide.length)} parser/data files changed elsewhere: ${touchedWide.slice(0, 6).join(', ')}`;
};

/** The upstream report: commits, latest tag, data files touched. @param {{ sub: string, from: string, to: string, data: string, wide: readonly string[] }} span */
const upstreamReport = ({ sub, from, to, data, wide }) => {
  const commits = git(['rev-list', '--count', `${from}..${to}`], sub);
  const tag = spawnSync('git', ['describe', '--tags', '--abbrev=0', to], {
    cwd: sub,
    encoding: 'utf8',
    windowsHide: true,
    timeout: GIT_TIMEOUT_MS,
  });
  const tagName = tag.status === 0 ? tag.stdout.trim() : '(no tag)';
  const tagDate = tag.status === 0 ? git(['log', '-1', '--format=%cs', tagName], sub) : '';
  const touched = git(['diff', '--name-only', from, to, '--', data], sub)
    .split('\n')
    .filter((l) => l !== '');
  console.log(
    `vendor-update: ${commits} commits ${from.slice(0, 8)}..${to.slice(0, 8)}, latest tag ${tagName} ${tagDate}`,
  );
  const touchedWide = git(['diff', '--name-only', from, to, '--', ...wide], sub)
    .split('\n')
    .filter((l) => l !== '');
  console.log(`vendor-update: ${dataReport(data, touched, touchedWide)}`);
};

/** @param {{ root: string, name: keyof typeof UPSTREAMS, commit: string | undefined }} run */
const update = ({ root, name, commit }) => {
  const up = UPSTREAMS[name];
  const sub = join(root, 'vendor', name);
  if (!existsSync(join(sub, '.git'))) {
    throw new DidNotRun(`vendor/${name} is not a checked-out submodule`);
  }
  const url = git(
    ['config', '-f', join(root, '.gitmodules'), `submodule.vendor/${name}.url`],
    root,
  );
  const from = git(['rev-parse', 'HEAD'], sub);
  git(['fetch', '-q', '--tags', url, up.branch], sub);
  const to = git(['rev-parse', `${commit ?? 'FETCH_HEAD'}^{commit}`], sub);
  upstreamReport({ sub, from, to, data: up.data, wide: up.wide });
  const stats = up.data.endsWith('/en')
    ? [`${up.data}/stats.ndjson`, `${up.data}/items.ndjson`]
    : [];
  const before = {
    derived: derivedOf(name).map((f) => readOr(join(root, f))),
    source: stats.map((f) => git(['show', `${from}:${f}`], sub)),
  };

  const steps = [
    ['vendor-sync', () => node('vendor-sync.mjs', [name, to], root)],
    [up.generator, () => node(up.generator, [], root)],
    [`${up.generator} --check`, () => node(up.generator, ['--check'], root)],
    ['check-vendor-stamps', () => node('check-vendor-stamps.mjs', [], root)],
  ];
  for (const [label, step] of /** @type {[string, () => number][]} */ (steps)) {
    const code = step();
    if (code === 2) {
      throw new DidNotRun(`${label} exited 2`);
    }
    if (code !== 0) {
      throw new Failed(`${label} exited ${String(code)}`);
    }
  }
  const say = (/** @type {string} */ line) => {
    console.log(`vendor-update: ${line}`);
  };
  for (const [i, f] of derivedOf(name).entries()) {
    say(summaryLine(f, keyedDiff(before.derived[i] ?? '', readOr(join(root, f)))));
  }
  for (const [i, f] of stats.entries()) {
    const after = git(['show', `${to}:${f}`], sub);
    const old = before.source[i] ?? '';
    say(summaryLine(`vendor/${name}/${f}`, keyedDiff(old, after)));
    if (f.endsWith('stats.ndjson')) {
      say(summaryLine(`vendor/${name} trade ids`, tradeIdDiff(old, after)));
    }
  }
  console.log(
    `vendor-update: vendor/${name} at ${to} (staged). Next: record the pin in apps/overlay/VENDOR.md, run the covering tests (the vendor-repin runbook)`,
  );
  return 0;
};

const USAGE = 'usage: node scripts/vendor-update.mjs <ee2|pob2|apt|pob1> [<commit>] [--root <dir>]';

const main = () => {
  try {
    const { values, positionals } = parseArgs({
      options: { root: { type: 'string' } },
      allowPositionals: true,
    });
    const [name, commit] = positionals;
    if (name === undefined || !Object.hasOwn(UPSTREAMS, name) || positionals.length > 2) {
      throw new DidNotRun(USAGE);
    }
    return update({
      root: resolve(values.root ?? DEFAULT_ROOT),
      name: /** @type {keyof typeof UPSTREAMS} */ (name),
      commit,
    });
  } catch (error) {
    if (error instanceof DidNotRun || error instanceof TypeError) {
      console.error(`vendor-update: did not run: ${error.message}`);
      return 2;
    }
    if (error instanceof Failed) {
      console.error(`vendor-update: failed: ${error.message}`);
      return 1;
    }
    throw error;
  }
};

if (fileURLToPath(import.meta.url) === resolve(process.argv[1] ?? '')) {
  process.exitCode = main();
}

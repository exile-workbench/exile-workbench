// Re-bases the PoE2 corpus oracle after an EE2 pin move (the vendor-repin runbook): runs throwaway copies of the corpus and rung-0 body tests that write each item's new parsed item, filters, stats, rung-0 stats and body into expected/, refreshes SOURCE.md's sha256 rows and prints every change grouped by JSON path.
// Usage: node scripts/rebase-poe2-corpus.mjs [--root <dir>]. Exit 0 nothing changed, 1 expected files rewritten (read the classes, name each upstream commit), 2 did not run.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import console from 'node:console';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';

const DEFAULT_ROOT = fileURLToPath(new URL('../', import.meta.url));
const CORPUS = 'packages/game-data/test/fixtures/poe2';
const CORPUS_TEST = 'packages/game-data/src/build-input.corpus.test.ts';
const BODY_TEST = 'apps/daemon/src/modules/price/rung0-body.contract.test.ts';
const COPY_SUFFIX = '.zz-rebase.test.ts';

class DidNotRun extends Error {}

/** One text replacement that must find its anchor. @param {string} text @param {string} anchor @param {string} by */
const must = (text, anchor, by) => {
  if (!text.includes(anchor)) {
    throw new DidNotRun(`anchor not found, the test changed: ${anchor.slice(0, 70)}`);
  }
  return text.replace(anchor, by);
};

const NL = 'String.fromCharCode(10)';
/** The expected folder as a JS string literal ending in a slash. @param {string} dir */
const dirLiteral = (dir) => JSON.stringify(dir + '/');

/** The corpus test, writing each item's actual parts into its expected file before comparing. @param {string} src @param {string} expectedDir */
export const corpusWriter = (src, expectedDir) =>
  must(
    must(
      src,
      "import { readdirSync, readFileSync } from 'node:fs';",
      "import { readdirSync, readFileSync, writeFileSync } from 'node:fs';",
    ),
    '  const differ = parts\n',
    `  { const p = ${dirLiteral(expectedDir)} + name.replace(/\\.txt$/, '.json'); const j = JSON.parse(readFileSync(p, 'utf8')); j.parsed = parts[0][1]; j.filters = parts[1][1]; j.stats = parts[2][1]; if (j.rung0) { j.rung0.stats = parts[3][1]; } writeFileSync(p, JSON.stringify(j, null, 2) + ${NL}); }\n  const differ = parts\n`,
  );

/** The rung-0 body test, writing each differing body into its expected file. @param {string} src @param {string} expectedDir */
export const bodyWriter = (src, expectedDir) =>
  must(
    must(
      src,
      "import { readdirSync } from 'node:fs';",
      "import { readdirSync, readFileSync, writeFileSync } from 'node:fs';",
    ),
    '      .filter(({ want, got }) => JSON.stringify(want) !== JSON.stringify(got))',
    `      .map((c) => { if (c.got.ok && (!c.want.ok || c.got.value !== c.want.value)) { const p = ${dirLiteral(expectedDir)} + c.name.replace(/\\.txt$/, '.json'); const j = JSON.parse(readFileSync(p, 'utf8')); j.rung0.body = c.got.value; writeFileSync(p, JSON.stringify(j, null, 2) + ${NL}); } return c; })\n      .filter(({ want, got }) => JSON.stringify(want) !== JSON.stringify(got))`,
  );

/** The sections of a 2-space JSON file: each key at depth 1 and 2 (`filters.rarity`) with its text. @param {string} text */
const sections = (text) => {
  /** @type {Map<string, string>} */ const out = new Map();
  /** @type {[string, string]} */ let open = ['', ''];
  for (const line of text.split('\n')) {
    const key = /^( {2}| {4})"([^"]+)":/.exec(line);
    if (key !== null) {
      open = key[1] === '  ' ? [key[2] ?? '', ''] : [open[0], key[2] ?? ''];
    }
    const path = open[1] === '' ? open[0] : `${open[0]}.${open[1]}`;
    out.set(path, `${out.get(path) ?? ''}${line}\n`);
  }
  return out;
};

/** The depth-2 sections (or depth-1 ones with no children) that differ between two expected files. @param {string} before @param {string} after */
export const changedSections = (before, after) => {
  const a = sections(before);
  const b = sections(after);
  return [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k));
};

/** SOURCE.md with every expected/ row's sha256 recomputed. @param {string} md @param {(file: string) => string} read */
export const refreshHashes = (md, read) =>
  md.replace(
    /^\| `(expected\/[^`]+)` \| (`[^`]+`) \| `[0-9a-f]{64}` \|$/gm,
    (/** @type {string} */ _, /** @type {string} */ file, /** @type {string} */ source) => {
      const hash = createHash('sha256').update(read(file), 'utf8').digest('hex');
      return `| \`${file}\` | ${source} | \`${hash}\` |`;
    },
  );

/** A pass ran when its vitest JSON report counts an executed (passed or failed) test. @param {string | null} report */
export const testsRan = (report) => {
  if (report === null) {
    return false;
  }
  const count = (/** @type {string} */ key) =>
    Number(new RegExp(`"${key}":\\s*(\\d+)`).exec(report)?.[1] ?? 0);
  return count('numPassedTests') + count('numFailedTests') > 0;
};

// Both passes run the corpus over the EE2 bundle: minutes on a slow machine, never unbounded.
const PASS_TIMEOUT_MS = 300_000;

/** @typedef {(root: string, expectedDir: string) => (string | null)[]} Passes */

/** The two writer passes: each test copy beside its test, run by vitest with a JSON report, then removed; each report's text or null. @type {Passes} */
const vitestPasses = (root, expectedDir) => {
  const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs');
  if (!existsSync(vitest)) {
    throw new DidNotRun(`${vitest} is missing: install the workspace first`);
  }
  const scratch = mkdtempSync(join(tmpdir(), 'ew-rebase-corpus-'));
  try {
    return [
      [CORPUS_TEST, corpusWriter],
      [BODY_TEST, bodyWriter],
    ].map(([test, writer], i) => {
      const copy = `${String(test)}${COPY_SUFFIX}`;
      const src = readFileSync(join(root, String(test)), 'utf8');
      writeFileSync(
        join(root, copy),
        /** @type {typeof corpusWriter} */ (writer)(src, expectedDir),
      );
      try {
        const report = join(scratch, `pass-${String(i)}.json`);
        // The copies fail where the old expected differs: the report says whether they ran, the files hold the result.
        const out = spawnSync(
          process.execPath,
          [vitest, 'run', copy, '--reporter=json', `--outputFile=${report}`],
          { cwd: root, stdio: 'ignore', windowsHide: true, timeout: PASS_TIMEOUT_MS },
        );
        if (out.error !== undefined) {
          throw new DidNotRun(`vitest on ${copy}: ${out.error.message}`);
        }
        return existsSync(report) ? readFileSync(report, 'utf8') : null;
      } finally {
        rmSync(join(root, copy), { force: true });
      }
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
};

/** @param {string} root @param {Passes} runPasses @param {readonly string[]} extraItems */
const rebaseOrThrow = (root, runPasses, extraItems) => {
  const expectedDir = join(root, CORPUS, 'expected').replaceAll('\\', '/');
  const itemsDir = join(root, CORPUS, 'items');
  if (!existsSync(expectedDir) || !existsSync(itemsDir)) {
    throw new DidNotRun(`${CORPUS}/expected or items is missing`);
  }
  const names = readdirSync(expectedDir).filter((n) => n.endsWith('.json'));
  const items = [...readdirSync(itemsDir).filter((n) => n.endsWith('.txt')), ...extraItems];
  const missing = items.filter((t) => !names.includes(t.replace(/\.txt$/, '.json')));
  if (missing.length > 0) {
    throw new DidNotRun(`no expected file for ${missing.join(', ')}`);
  }
  const before = new Map(names.map((n) => [n, readFileSync(join(expectedDir, n), 'utf8')]));
  const reports = runPasses(root, expectedDir);
  if (reports.length !== 2 || !reports.every(testsRan)) {
    throw new DidNotRun(
      'a writer pass executed no test (its JSON report is missing or counts none)',
    );
  }
  /** @type {Map<string, Set<string>>} */ const classes = new Map();
  for (const name of names) {
    const after = readFileSync(join(expectedDir, name), 'utf8');
    for (const path of changedSections(before.get(name) ?? '', after)) {
      classes.set(path, (classes.get(path) ?? new Set()).add(name));
    }
  }
  const changed = names.filter((n) => before.get(n) !== readFileSync(join(expectedDir, n), 'utf8'));
  const sourceMd = join(root, CORPUS, 'SOURCE.md');
  writeFileSync(
    sourceMd,
    refreshHashes(readFileSync(sourceMd, 'utf8'), (f) =>
      readFileSync(join(root, CORPUS, f), 'utf8'),
    ),
  );
  for (const [path, files] of [...classes].toSorted((x, y) => y[1].size - x[1].size)) {
    console.log(
      `rebase-poe2-corpus: ${String(files.size)} files ${path} (${[...files].slice(0, 3).join(', ')})`,
    );
  }
  console.log(
    `rebase-poe2-corpus: ${String(changed.length)} expected files rewritten, SOURCE.md hashes refreshed`,
  );
  return changed.length === 0 ? 0 : 1;
};

/** Names why the re-base did not run and answers its exit code, 2. @param {unknown} error */
const didNotRun = (error) => {
  console.error(
    `rebase-poe2-corpus: did not run: ${error instanceof Error ? error.message : String(error)}`,
  );
  return 2;
};

/**
 * The re-base's exit code: any error is "did not run" (2), never a count of files.
 * @param {string} root @param {Passes} [runPasses] the writer passes (a test seam) @param {readonly string[]} [extraItems] item names added to the corpus listing (a test seam)
 */
export const rebase = (root, runPasses = vitestPasses, extraItems = []) => {
  try {
    return rebaseOrThrow(root, runPasses, extraItems);
  } catch (error) {
    return didNotRun(error);
  }
};

const main = () => {
  try {
    const { values } = parseArgs({ options: { root: { type: 'string' } } });
    return rebase(resolve(values.root ?? DEFAULT_ROOT));
  } catch (error) {
    return didNotRun(error);
  }
};

if (fileURLToPath(import.meta.url) === resolve(process.argv[1] ?? '')) {
  process.exitCode = main();
}

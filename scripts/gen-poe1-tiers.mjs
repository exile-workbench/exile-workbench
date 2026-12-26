// Writes packages/game-data/data/poe1/mod-weights.json, bases.json and mod-affixes.json (S28 R4a) from the pinned vendor/pob1 tree and APT's en stats.ndjson (S23 R1, R2, AC1); --check rebuilds both and compares.
// Usage: node scripts/gen-poe1-tiers.mjs [--check] [--root <dir>] [--out <dir>]. Exit 0 written or equal, 1 a defect or a differing file (its first differing key named), 2 did not run (an input or a committed file missing).
// Port of the old pricer's scripts/build-mod-weights.mjs (gear rows cut after `default`, the jewel class tables) with its stat key read through APT's matchers; the layout: spec S23 R2.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import console from 'node:console';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';
import { AFFIX_TABLES, buildAffixes, lf, listOf, ordinal, textsOf } from './poe1-affixes.mjs';

const DEFAULT_ROOT = fileURLToPath(new URL('../', import.meta.url));
const OUT_DIR = 'packages/game-data/data/poe1';
const POB1 = 'vendor/pob1';
const APT_DATA = 'vendor/apt/renderer/public/data/en';
const GENERATOR = 'scripts/gen-poe1-tiers.mjs';
const SOURCE =
  'PathOfBuildingCommunity/PathOfBuilding src/Data + SnosMe/awakened-poe-trade stats.ndjson';
const LEAST_GEAR = 3000;
const LEAST_JEWEL = 300;
const LEAST_BASES = 900;

class DidNotRun extends Error {}

// old: build-mod-weights.mjs:37-79, the jewel tables and their per-base tag sets.
const ABYSS_KINDS = Object.freeze(['melee', 'ranged', 'caster', 'summoner', 'special']);
const CLUSTER_SIZES = Object.freeze(['small', 'medium', 'large']);
const PLAIN_JEWELS = Object.freeze({
  crimson_jewel: ['strjewel', 'not_dex', 'not_int'],
  viridian_jewel: ['dexjewel', 'not_str', 'not_int'],
  cobalt_jewel: ['intjewel', 'not_str', 'not_dex'],
  prismatic_jewel: ['strjewel', 'dexjewel', 'intjewel'],
});
/** @param {readonly string[]} tags */
const plainBase = (tags) => new Set(['jewel', ...tags, 'default']);
/** @param {string} kind */
const abyssBase = (kind) => new Set([`abyss_jewel_${kind}`, 'abyss_jewel', 'default']);
/** @param {string} size */
const clusterBase = (size) => new Set([`expansion_jewel_${size}`, 'jewel', 'default']);
/** @type {readonly { file: string, classes: Record<string, Set<string>[]>, matchAny?: (key: string) => boolean }[]} */
const JEWEL_TABLES = Object.freeze([
  {
    file: 'ModJewel',
    classes: {
      jewel: Object.values(PLAIN_JEWELS).map(plainBase),
      ...Object.fromEntries(
        Object.entries(PLAIN_JEWELS).map(([tag, tags]) => [tag, [plainBase(tags)]]),
      ),
    },
  },
  {
    file: 'ModJewelAbyss',
    classes: {
      abyss_jewel: ABYSS_KINDS.map(abyssBase),
      ...Object.fromEntries(ABYSS_KINDS.map((k) => [`abyss_jewel_${k}`, [abyssBase(k)]])),
    },
  },
  {
    file: 'ModJewelCluster',
    // old: build-mod-weights.mjs:67-73, an enchant-gated notable counts as matched; the second-notable multiplier does not.
    matchAny: (key) => key.includes('affliction_') && !key.startsWith('has_affliction'),
    classes: {
      cluster_jewel: CLUSTER_SIZES.map(clusterBase),
      ...Object.fromEntries(CLUSTER_SIZES.map((s) => [`expansion_jewel_${s}`, [clusterBase(s)]])),
    },
  },
]);
/** The class tag of each jewel table, the one every jewel item carries (old JEWEL_CLASS_TAGS). */
const JEWEL_CLASS_TAGS = JEWEL_TABLES.map((t) => Object.keys(t.classes)[0] ?? '');
/** APT select labels a ranked item meets; null is the fallback (old RANKED_LABELS). */
const RANKED_LABELS = Object.freeze([null, 'WEAPON', 'ARMOUR']);

/** @param {string} text */
// eslint-disable-next-line no-restricted-properties -- generator input: the APT ndjson the pinned submodule holds
const parseJsonLine = (text) => /** @type {unknown} */ (JSON.parse(text));
/** @param {unknown} v @returns {Record<string, unknown>} */
const rec = (v) =>
  typeof v === 'object' && v !== null ? /** @type {Record<string, unknown>} */ (v) : {};
/** @param {unknown} v @returns {unknown[]} */
const arr = (v) => (Array.isArray(v) ? v : []);

// ------------------------------------------------------------------ APT's matchers

/** A text with its rolls as `#`: `+(8-12) to Strength` -> `+# to Strength`. @param {string} text */
const templated = (text) =>
  text.replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, '#').replace(/(?<![\w#])\d+(?:\.\d+)?/g, '#');

/** The table keys (`3299347043`) of an APT stat a ranked item can parse to. @param {unknown} stat @param {unknown} label */
const keysOf = (stat, label) =>
  RANKED_LABELS.includes(/** @type {string | null} */ (label ?? null))
    ? arr(rec(rec(rec(stat)['trade'])['ids'])['explicit']).map((id) =>
        String(id).replace(/^[a-z]+\.stat_/, ''),
      )
    : [];

/** APT's matcher strings -> the table keys each reads as. @param {string} ndjson */
const matcherIndex = (ndjson) => {
  /** @type {Map<string, Set<string>>} */
  const index = new Map();
  for (const line of lf(ndjson)
    .split('\n')
    .filter((l) => l.length > 0)) {
    const group = rec(parseJsonLine(line));
    const tests = arr(rec(group['resolve'])['test']);
    const stats = Array.isArray(group['stats']) ? group['stats'] : [group];
    stats.forEach((stat, i) => {
      const keys = keysOf(stat, tests[i]);
      for (const m of arr(rec(stat)['matchers'])) {
        const raw = rec(m)['string'];
        const string = typeof raw === 'string' ? raw.trim() : '';
        const known = index.get(string) ?? new Set();
        keys.forEach((k) => known.add(k));
        index.set(string, known);
      }
    });
  }
  return index;
};

// ------------------------------------------------------------------ PoB's mod tables

const ENTRY_RE = /^\s*\["(\w+)"\]\s*=\s*\{\s*type\s*=\s*"(Prefix|Suffix)"/;
/** APT's matchers carry no `+` before a roll (`# to maximum Life`): the exact text first, then its template. */
const lookUp = (/** @type {Map<string, Set<string>>} */ index, /** @type {string} */ text) =>
  index.get(text) ?? index.get(templated(text)) ?? index.get(templated(text).replace(/\+#/g, '#'));

/** The table keys of one stat text: whole, else line by line; a line no matcher reads lands in `unkeyed`. */
const keysOfText = (
  /** @type {Map<string, Set<string>>} */ index,
  /** @type {string} */ text,
  /** @type {Set<string>} */ unkeyed,
) => {
  const whole = lookUp(index, text);
  if (whole !== undefined && whole.size > 0) {
    return [...whole];
  }
  return text.split('\n').flatMap((line) => {
    const found = lookUp(index, line);
    if (found === undefined || found.size === 0) {
      unkeyed.add(templated(line));
    }
    return [...(found ?? [])];
  });
};

/**
 * One table's entries with the table keys APT reads their texts as. A row whose weight keys and values differ in
 * length is a defect; a text no matcher reads is listed in `unkeyed`.
 * @param {{ lua: string, file: string }} table @param {Map<string, Set<string>>} index @param {{ errors: string[], unkeyed: Set<string> }} out
 */
const readEntries = ({ lua, file }, index, out) => {
  const entries = [];
  for (const line of lf(lua).split('\n')) {
    const id = ENTRY_RE.exec(line)?.[1];
    if (id === undefined) {
      continue;
    }
    const level = Number(/\blevel\s*=\s*(\d+)/.exec(line)?.[1] ?? NaN);
    const weightKey = listOf(line, 'weightKey');
    const weightVal = listOf(line, 'weightVal').map(Number);
    const multKey = listOf(line, 'weightMultiplierKey');
    const multVal = listOf(line, 'weightMultiplierVal').map(Number);
    if (
      Number.isNaN(level) ||
      weightKey.length !== weightVal.length ||
      multKey.length !== multVal.length
    ) {
      out.errors.push(`${file} ${id}: no level or weight keys and values of unequal length`);
      continue;
    }
    const keys = new Set(textsOf(line).flatMap((t) => keysOfText(index, t, out.unkeyed)));
    entries.push({ level, weightKey, weightVal, multKey, multVal, keys: [...keys] });
  }
  return entries;
};

/** @param {readonly [readonly string[], readonly number[]]} list @param {(k: string) => boolean} has @param {number} absent */
const firstMatch = ([keys, vals], has, absent) => {
  const i = keys.findIndex(has);
  return i === -1 ? absent : (vals[i] ?? absent);
};

/** old gearEntryOf: `[level, keys, vals]` cut after `default`, jewel class tags fenced at 0 ahead of a default weight. */
const gearEntryOf = (/** @type {ReturnType<typeof readEntries>[number]} */ e) => {
  const cut = e.weightKey.indexOf('default');
  const keys = cut === -1 ? e.weightKey : e.weightKey.slice(0, cut + 1);
  const vals = e.weightVal.slice(0, keys.length);
  if (!vals.some((v) => v > 0)) {
    return null;
  }
  if (cut !== -1 && (vals[cut] ?? 0) > 0) {
    return [e.level, [...JEWEL_CLASS_TAGS, ...keys], [...JEWEL_CLASS_TAGS.map(() => 0), ...vals]];
  }
  return [e.level, keys, vals];
};

/** old jewelRows: per key the rows of the base that rolls the most tiers, weights resolved per base. */
const jewelRows = (
  /** @type {ReturnType<typeof readEntries>} */ entries,
  /** @type {Set<string>[]} */ bases,
  /** @type {((k: string) => boolean) | undefined} */ matchAny,
) => {
  /** @type {Map<string, [number, number][]>} */
  const byKey = new Map();
  for (const base of bases) {
    const has = (/** @type {string} */ k) => base.has(k) || (matchAny?.(k) ?? false);
    /** @type {Map<string, [number, number][]>} */
    const rows = new Map();
    for (const e of entries) {
      const weight =
        (firstMatch([e.weightKey, e.weightVal], has, 0) *
          firstMatch([e.multKey, e.multVal], has, 100)) /
        100;
      if (weight <= 0) {
        continue;
      }
      e.keys.forEach((k) => rows.set(k, [...(rows.get(k) ?? []), [e.level, weight]]));
    }
    for (const [k, tiers] of rows) {
      if ((byKey.get(k)?.length ?? 0) < tiers.length) {
        byKey.set(k, tiers);
      }
    }
  }
  return byKey;
};

/**
 * The jewel tables' rows under each class tag, a union row fencing its per-base tags at 0 (old jewelEntryOf).
 * @param {Inputs} inputs @param {Map<string, Set<string>>} index @param {{ errors: string[], unkeyed: Set<string>, push: (k: string, row: unknown[]) => void }} out
 */
const addJewelRows = (inputs, index, out) => {
  for (const table of JEWEL_TABLES) {
    const entries = readEntries(
      { lua: inputs.mods[table.file] ?? '', file: table.file },
      index,
      out,
    );
    if (entries.length < LEAST_JEWEL) {
      out.errors.push(
        `${table.file}: ${String(entries.length)} entries, expected ${String(LEAST_JEWEL)}`,
      );
    }
    const [union, ...perBase] = Object.keys(table.classes);
    for (const [tag, bases] of Object.entries(table.classes)) {
      const ahead = tag === union ? perBase : [];
      const rows = jewelRows(entries, bases, table.matchAny);
      if (rows.size === 0) {
        out.errors.push(`${table.file}: class tag ${tag} produced 0 rows`);
      }
      for (const [k, tiers] of rows) {
        tiers.forEach(([level, w]) => {
          out.push(k, [level, [...ahead, tag], [...ahead.map(() => 0), w]]);
        });
      }
    }
  }
};

/** @param {Inputs} inputs */
const buildModWeights = (inputs) => {
  const index = matcherIndex(inputs.stats);
  /** @type {Map<string, unknown[][]>} */
  const stats = new Map();
  const out = {
    errors: /** @type {string[]} */ ([]),
    unkeyed: /** @type {Set<string>} */ (new Set()),
    push: (/** @type {string} */ k, /** @type {unknown[]} */ row) => {
      stats.set(k, [...(stats.get(k) ?? []), row]);
    },
  };
  const gear = readEntries(
    { lua: inputs.mods['ModExplicit'] ?? '', file: 'ModExplicit' },
    index,
    out,
  );
  if (gear.length < LEAST_GEAR) {
    out.errors.push(`ModExplicit: ${String(gear.length)} entries, expected ${String(LEAST_GEAR)}`);
  }
  for (const e of gear) {
    const row = gearEntryOf(e);
    if (row !== null) {
      e.keys.forEach((k) => {
        out.push(k, row);
      });
    }
  }
  addJewelRows(inputs, index, out);
  const lines = [...stats.keys()]
    .toSorted(ordinal)
    .map(
      (k) =>
        `${JSON.stringify(k)}:${JSON.stringify((stats.get(k) ?? []).toSorted((a, b) => Number(b[0]) - Number(a[0])))}`,
    );
  const meta = { source: SOURCE, commit: inputs.commit, apt: inputs.apt, generator: GENERATOR };
  const text = `{"_meta":${JSON.stringify(meta)},\n"jewelClassTags":${JSON.stringify(JEWEL_CLASS_TAGS)},\n"stats":{\n${lines.join(',\n')}\n},\n"unkeyed":${JSON.stringify([...out.unkeyed].toSorted(ordinal))}\n}\n`;
  return { text, errors: out.errors };
};

// ------------------------------------------------------------------ bases.json

/** Per base type its PoB tags and which of armour, evasion and energy shield its armour block names. @param {Inputs} inputs */
const buildBases = (inputs) => {
  /** @type {string[]} */
  const errors = [];
  /** @type {Map<string, string>} */
  const bases = new Map();
  for (const [file, lua] of inputs.bases) {
    for (const block of lf(lua)
      .split(/\nitemBases\[/)
      .slice(1)) {
      const name = /^"([^"]+)"/.exec(block)?.[1];
      const tags = /\btags = \{([^}]*)\}/.exec(block)?.[1];
      if (name === undefined || tags === undefined) {
        errors.push(`Bases/${file}: a base with no name or tags`);
        continue;
      }
      const armour = /\barmour = \{([^}]*)\}/.exec(block)?.[1] ?? '';
      const row = {
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter((t) => t.endsWith(' = true'))
          .map((t) => t.slice(0, -' = true'.length))
          .toSorted(ordinal),
        armour: armour.includes('ArmourBaseMin'),
        evasion: armour.includes('EvasionBaseMin'),
        energyShield: armour.includes('EnergyShieldBaseMin'),
      };
      // A later file's base of the same name overwrites, as PoB's own table load does.
      bases.set(name, JSON.stringify(row));
    }
  }
  if (bases.size < LEAST_BASES) {
    errors.push(`Bases: ${String(bases.size)} bases, expected ${String(LEAST_BASES)}`);
  }
  const lines = [...bases.keys()]
    .toSorted(ordinal)
    .map((n) => `${JSON.stringify(n)}:${bases.get(n) ?? ''}`);
  const meta = { source: SOURCE, commit: inputs.commit, generator: GENERATOR };
  return {
    text: `{"_meta":${JSON.stringify(meta)},\n"bases":{\n${lines.join(',\n')}\n}\n}\n`,
    errors,
  };
};

// ------------------------------------------------------------------ inputs and run

/** @param {string} dir */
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

/** The folder's Lua files, its subfolders' included, by name; none where it is absent. @param {string} dir */
const luaFiles = (dir) =>
  (existsSync(dir) ? readdirSync(dir, { recursive: true }) : [])
    .map(String)
    .filter((f) => f.endsWith('.lua'))
    .toSorted(ordinal)
    .map((f) => /** @type {const} */ ([f, readFileSync(join(dir, f), 'utf8')]));

/** @typedef {{ commit: string, apt: string, stats: string, mods: Record<string, string>, bases: (readonly [string, string])[], scalability: string, uniques: string }} Inputs */
/** @param {string} root @returns {Inputs} */
const readInputs = (root) => {
  const commit = pinOf(join(root, POB1));
  const data = join(root, POB1, 'src', 'Data');
  const files = AFFIX_TABLES;
  return {
    commit,
    apt: pinOf(join(root, 'vendor', 'apt')),
    stats: mustRead(join(root, APT_DATA, 'stats.ndjson')),
    mods: Object.fromEntries(files.map((f) => [f, mustRead(join(data, `${f}.lua`))])),
    scalability: mustRead(join(data, 'ModScalability.lua')),
    uniques: luaFiles(join(data, 'Uniques'))
      .map(([, lua]) => lua)
      .join('\n'),
    bases: luaFiles(join(data, 'Bases')),
  };
};

/** The first line that differs, as its key (`"3299347043"`) or its line number. @param {string} a @param {string} b */
const firstDiff = (a, b) => {
  const left = a.split('\n');
  const right = b.split('\n');
  const i = left.findIndex((l, n) => l !== right[n]);
  const line = i === -1 ? (right[left.length] ?? '') : (left[i] ?? '');
  return /^"([^"]+)":/.exec(line)?.[1] ?? `line ${String((i === -1 ? left.length : i) + 1)}`;
};

/** @param {{ check: boolean, root: string, out: string }} o */
const run = ({ check, root, out }) => {
  const inputs = readInputs(root);
  const built = [
    { path: join(out, 'mod-weights.json'), ...buildModWeights(inputs) },
    { path: join(out, 'bases.json'), ...buildBases(inputs) },
    {
      path: join(out, 'mod-affixes.json'),
      ...buildAffixes(
        inputs.mods,
        { source: SOURCE, commit: inputs.commit, generator: GENERATOR },
        inputs,
      ),
    },
  ];
  const errors = built.flatMap((b) => b.errors);
  if (errors.length > 0) {
    console.error(
      `gen-poe1-tiers: ${String(errors.length)} defect(s) in the PoB1 tables, nothing written:\n  ${errors.slice(0, 40).join('\n  ')}`,
    );
    return 1;
  }
  if (!check) {
    mkdirSync(out, { recursive: true });
    built.forEach((f) => {
      writeFileSync(f.path, f.text);
    });
    console.log(`gen-poe1-tiers: wrote ${built.map((f) => f.path).join(', ')}`);
    return 0;
  }
  const differ = built
    .map((f) => ({ path: f.path, committed: mustRead(f.path), text: f.text }))
    .filter((f) => f.committed !== f.text);
  for (const f of differ) {
    console.error(
      `gen-poe1-tiers: ${f.path} differs from a rebuild of the pinned trees at key ${firstDiff(f.committed, f.text)} (a hand edit, or a pin moved): node ${GENERATOR}`,
    );
  }
  if (differ.length === 0) {
    console.log(`gen-poe1-tiers: ${built.map((f) => f.path).join(', ')} equal a rebuild`);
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
      console.error(`gen-poe1-tiers: did not run: ${error.message}`);
      return 2;
    }
    throw error;
  }
};

process.exitCode = main();

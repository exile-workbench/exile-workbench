// The PoE1 affix table of gen-poe1-tiers.mjs (S28 R4a): data/poe1/mod-affixes.json, every named prefix and suffix of PoB1's mod tables with its level, group, bases and roll ranges, each base's own implicit wording, and whether a unique's line scales; and the Lua line readers both tables use.

/** @param {string} text */
export const lf = (text) => text.replace(/\r\n/g, '\n');
/** @param {string} a @param {string} b */
export const ordinal = (a, b) => (a < b ? -1 : Number(a > b));

export const listOf = (/** @type {string} */ line, /** @type {string} */ name) =>
  (new RegExp(`\\b${name}\\s*=\\s*\\{([^}]*)\\}`).exec(line)?.[1] ?? '')
    .split(',')
    .map((s) => s.trim().replace(/^"|"$/g, ''))
    .filter((s) => s.length > 0);
/** The stat texts of an entry: its quoted members before `statOrder`, a multi-line stat kept whole. @param {string} line */
export const textsOf = (line) =>
  [...(line.split('statOrder')[0] ?? '').matchAll(/, "((?:[^"\\]|\\.)*)"/g)].map((m) =>
    (m[1] ?? '').replace(/\\n/g, '\n'),
  );

/** Every table whose named prefixes and suffixes an item can carry; ModMaster's rows hold no weights and no trade hashes. */
export const AFFIX_TABLES = Object.freeze([
  'ModExplicit',
  'ModJewel',
  'ModJewelAbyss',
  'ModJewelCluster',
  'ModFlask',
  'ModVeiled',
  'ModDelve',
  'ModMaster',
]);
const LEAST_AFFIXES = 1000;
const LEAST_SCALES = 2000;

/** A range `(8-12)`, `(-20--10)` or a fixed number, its opening paren and signs unread. */
const ROLL = /(\d+(?:\.\d+)?)(?:--?(\d+(?:\.\d+)?)(?=\)))?/g;
/** Each number of a stat text as `[low, high]`, signs dropped: `(8-12)` is `[8,12]`, a fixed `4` is `[4,4]`. @param {string} text */
const rollsOf = (text) =>
  [...text.matchAll(ROLL)].map((m) => {
    const low = Number(m[1]);
    const high = Number(m[2] ?? m[1]);
    return [Math.min(low, high), Math.max(low, high)];
  });

/** A row's `tradeHashes`: the stat number and the rolls of its texts. @param {string} line */
const hashRolls = (line) =>
  Object.fromEntries(
    [...line.matchAll(/\[(\d+)\] = \{((?: "(?:[^"\\]|\\.)*",?)*) \}/g)].map((m) => [
      m[1] ?? '',
      rollsOf(m[2] ?? ''),
    ]),
  );

/** A roll line as its wording: ranges and numbers `#`, their signs out. @param {string} text */
const wordingOf = (text) =>
  text.replace(/[+-]?\([\d.+-]+\)/g, '#').replace(/[+-]?\d+(?:\.\d+)?/g, '#');

/** A row of `ModScalability.lua`: `\t["<wording>"] = { <a flag per number> },`. */
const KEY_START = '\t["';
const KEY_END = '"] = {';

/** A wording on one line. @param {string} text */
const flat = (text) => wordingOf(text).replace(/\n|\\n/g, ' ');

/**
 * Of PoB's scalability table the wordings a unique of its own list holds, 1 = every number scales, 0 = none does (the
 * game's `Unscalable Value`). A wording with no number to scale, or whose rows disagree, says nothing and is left out.
 * @param {string} scalability `ModScalability.lua` @param {string} uniques every `Uniques/*.lua`
 */
const scalesOf = (scalability, uniques) => {
  const held = flat(lf(uniques).replace(/\{[^{}\n]*\}/g, ''));
  /** @type {Map<string, Set<string>>} */
  const found = new Map();
  for (const line of lf(scalability).split('\n')) {
    const at = line.indexOf(KEY_END);
    if (!line.startsWith(KEY_START) || at === -1) {
      continue;
    }
    const flags = [...line.slice(at).matchAll(/isScalable = (true|false)/g)].map((m) => m[1] ?? '');
    const wording = flat(line.slice(KEY_START.length, at)).replace(/[+-]#/g, '#');
    const known = found.get(wording) ?? new Set();
    (flags.length === 0 ? ['none'] : flags).forEach((flag) => known.add(flag));
    found.set(wording, known);
  }
  return [...found]
    .filter(([wording, flags]) => flags.size === 1 && !flags.has('none') && held.includes(wording))
    .map(([wording, flags]) => /** @type {const} */ ([wording, flags.has('true') ? 1 : 0]))
    .toSorted(([a], [b]) => ordinal(a, b));
};

/** Per base (a variant's ` (Fire/Cold)` out of its name) each wording set its implicit has. @param {readonly (readonly [string, string])[]} bases */
const implicitsOf = (bases) => {
  /** @type {Map<string, Set<string>>} */
  const found = new Map();
  for (const [, lua] of bases) {
    for (const block of lf(lua)
      .split(/\nitemBases\[/)
      .slice(1)) {
      const name = (/^"([^"]+)"/.exec(block)?.[1] ?? '').replace(/ \([^)]*\)$/, '');
      const text = /\bimplicit = "([^"]*)"/.exec(block)?.[1];
      const lines = text === undefined ? [] : text.split('\\n').map(wordingOf);
      const set = JSON.stringify(lines.toSorted(ordinal));
      found.set(name, (found.get(name) ?? new Set()).add(set));
    }
  }
  return found;
};

/**
 * Per affix name its rows `[P or S, level, group, weight keys, rolls by trade hash, rolls of the whole row, table]`; a
 * weight key of 0 is written `!key`.
 * @param {Record<string, string>} mods @param {Record<string, string>} meta
 * @param {{ bases: readonly (readonly [string, string])[], scalability: string, uniques: string }} inputs
 */
export const buildAffixes = (mods, meta, { bases, scalability, uniques }) => {
  /** @type {string[]} */
  const errors = [];
  /** @type {Map<string, Set<string>>} */
  const affixes = new Map();
  for (const file of AFFIX_TABLES) {
    for (const line of lf(mods[file] ?? '').split('\n')) {
      const head = /type = "(Prefix|Suffix)", affix = "([^"]+)"/.exec(line);
      if (head === null) {
        continue;
      }
      const level = Number(/\blevel\s*=\s*(\d+)/.exec(line)?.[1] ?? NaN);
      const group = /\bgroup = "([^"]*)"/.exec(line)?.[1];
      const keys = listOf(line, 'weightKey');
      const values = listOf(line, 'weightVal').map(Number);
      if (Number.isNaN(level) || group === undefined || keys.length !== values.length) {
        errors.push(`${file} ${head[2] ?? ''}: no level, no group or weights of unequal length`);
        continue;
      }
      const row = [
        head[1] === 'Prefix' ? 'P' : 'S',
        level,
        group,
        keys.map((k, i) => ((values[i] ?? 0) > 0 ? k : `!${k}`)),
        hashRolls(line),
        textsOf(line).flatMap(rollsOf),
        file,
      ];
      const name = head[2] ?? '';
      affixes.set(name, (affixes.get(name) ?? new Set()).add(JSON.stringify(row)));
    }
  }
  if (affixes.size < LEAST_AFFIXES) {
    errors.push(`affix tables: ${String(affixes.size)} names, expected ${String(LEAST_AFFIXES)}`);
  }
  const scales = scalesOf(scalability, uniques);
  if (scales.length < LEAST_SCALES) {
    errors.push(`scales: ${String(scales.length)} wordings, expected ${String(LEAST_SCALES)}`);
  }
  const lines = [...affixes.keys()]
    .toSorted(ordinal)
    .map((n) => `${JSON.stringify(n)}:[${[...(affixes.get(n) ?? [])].join(',')}]`);
  const implicits = implicitsOf(bases);
  const own = [...implicits.keys()]
    .toSorted(ordinal)
    .map((n) => `${JSON.stringify(n)}:[${[...(implicits.get(n) ?? [])].join(',')}]`);
  const scaled = scales.map(([wording, n]) => `${JSON.stringify(wording)}:${String(n)}`);
  return {
    text: `{"_meta":${JSON.stringify(meta)},\n"affixes":{\n${lines.join(',\n')}\n},\n"implicits":{\n${own.join(',\n')}\n},\n"scales":{\n${scaled.join(',\n')}\n}\n}\n`,
    errors,
  };
};

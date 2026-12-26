// Reads PoB2's generated Lua for gen-poe2-tiers.mjs (S6 R21): the one-line Lua literal reader, the mod table rows and the Bases files. Exports parseLua, readModFile, readBasesFile, BASE_KEYS.
// A PoB2 export in another layout is named in `errors`, never thins a table. Port of the old pricer's build-poe2-mod-tiers.mjs and build-poe2-bases.mjs readers.

/** @type {Readonly<Record<string, string>>} */
const KINDS = Object.freeze({
  Prefix: 'P',
  Suffix: 'S',
  '?': '?',
  Corrupted: 'C',
  SpecialCorrupted: 'X',
});
const REQUIRED = Object.freeze(['type', 'tags', 'implicitModTypes', 'req']);
const NUMBER_FIELDS = Object.freeze([
  'quality',
  'socketLimit',
  'jewelSocketLimit',
  'spirit',
  'charmLimit',
]);
const OBJECT_FIELDS = Object.freeze(['armour', 'weapon', 'flask', 'charm']);
export const BASE_KEYS = Object.freeze([
  ...['name', 'file', 'type', 'subType', 'tags', 'implicits', 'implicitModTypes', 'req', 'hidden'],
  ...NUMBER_FIELDS,
  ...OBJECT_FIELDS,
  ...['variantList', 'grantedSkillsHaveNoReservation', 'shadowed', 'category'],
]);

/** @param {string} text */
const lf = (text) => text.replace(/\r\n/g, '\n');
/** @param {unknown} v @returns {Record<string, unknown>} */
const rec = (v) =>
  typeof v === 'object' && v !== null ? /** @type {Record<string, unknown>} */ (v) : {};
/** @param {string} e */
const unescape = (e) => ({ n: '\n', t: '\t' })[e] ?? e;
/** @param {unknown} e */
const messageOf = (e) => (e instanceof Error ? e.message : String(e));

// ------------------------------------------------------------------ the Lua literal reader

/** @typedef {string | number | boolean | LuaTable} LuaValue */
/** @typedef {{ keyed: [string, LuaValue][], list: LuaValue[] }} LuaTable */

/** A scalar at the start of `rest`: a string, a number or a boolean, with its length. @param {string} rest @returns {[LuaValue, number]} */
const scalarAt = (rest) => {
  const str = /^"((?:[^"\\]|\\.)*)"/.exec(rest);
  if (str !== null) {
    return [(str[1] ?? '').replace(/\\(.)/g, (_, e) => unescape(String(e))), str[0].length];
  }
  const num = /^-?\d+(?:\.\d+)?/.exec(rest);
  if (num !== null) {
    return [Number(num[0]), num[0].length];
  }
  const word = /^(?:true|false)(?!\w)/.exec(rest);
  if (word === null) {
    throw new Error(`unexpected token at ${JSON.stringify(rest.slice(0, 20))}`);
  }
  return [word[0] === 'true', word[0].length];
};

/** One Lua literal as PoB2 writes it on one line (`name =`, `["name"] =` and `[digits] =` keys). @param {string} src @returns {LuaValue} */
export const parseLua = (src) => {
  const at = { i: 0 };
  const skip = () => {
    at.i += /^\s*/.exec(src.slice(at.i))?.[0].length ?? 0;
  };
  /** @returns {LuaValue} */
  const value = () => {
    skip();
    if (src[at.i] !== '{') {
      const [v, length] = scalarAt(src.slice(at.i));
      at.i += length;
      return v;
    }
    at.i++;
    /** @type {LuaTable} */ const table = { keyed: [], list: [] };
    skip();
    while (src[at.i] !== '}') {
      if (at.i >= src.length) {
        throw new Error('unterminated table');
      }
      const key = /^(?:([A-Za-z_]\w*)|\["?([^"\]]+)"?\])\s*=(?!=)/.exec(src.slice(at.i));
      at.i += key?.[0].length ?? 0;
      const v = value();
      if (key === null) {
        table.list.push(v);
      } else {
        table.keyed.push([key[1] ?? key[2] ?? '', v]);
      }
      skip();
      if (src[at.i] === ',' || src[at.i] === ';') {
        at.i++;
      } else if (src[at.i] !== '}') {
        throw new Error(`expected , or } at ${String(at.i)}`);
      }
      skip();
    }
    at.i++;
    return table;
  };
  const v = value();
  skip();
  if (at.i !== src.length) {
    throw new Error(`expected the end at ${String(at.i)}`);
  }
  return v;
};

/** @param {LuaValue | undefined} v @returns {v is LuaTable} */
const isTable = (v) => typeof v === 'object';
/** A listed table -> an array, any other -> an object (an empty `{ }` is {}). @param {LuaValue} v @returns {unknown} */
const plain = (v) => {
  if (!isTable(v)) {
    return v;
  }
  if (v.keyed.length > 0 && v.list.length > 0) {
    throw new Error('a table with both keyed and listed values');
  }
  return v.list.length > 0
    ? v.list.map(plain)
    : Object.fromEntries(v.keyed.map(([k, x]) => [k, plain(x)]));
};
/** @param {LuaTable} t */
const fieldsOf = (t) => new Map(t.keyed);

// ------------------------------------------------------------------ mod rows

/** @param {LuaValue | undefined} v */
const strings = (v) => (isTable(v) ? v.list.filter((x) => typeof x === 'string') : []);

/** A row's `[hash] = { texts }` pairs; an empty text is PoB's placeholder for a hash with no line. @param {LuaValue | undefined} v */
const tradeOf = (v) =>
  isTable(v)
    ? v.keyed.map(([hash, texts]) => [hash, strings(texts).filter((s) => s.length > 0)])
    : null;

/** Why a row is refused, or null. @param {Map<string, LuaValue>} f @param {string} kind @param {readonly string[]} kinds */
const rowDefect = (f, kind, kinds) => {
  const keys = f.get('weightKey');
  const vals = f.get('weightVal');
  if (!kinds.includes(kind)) {
    return `kind "${kind}" is not one this file carries`;
  }
  if (
    !Number.isInteger(f.get('level')) ||
    !isTable(keys) ||
    !isTable(vals) ||
    !isTable(f.get('tradeHashes'))
  ) {
    return 'missing a level / weightKey / weightVal / tradeHashes';
  }
  const pairs = keys.list.length === vals.list.length;
  return pairs && vals.list.every((x) => Number.isInteger(x) && Number(x) >= 0)
    ? null
    : `weightKey and weightVal do not pair (${String(keys.list.length)} keys, ${String(vals.list.length)} values)`;
};

/** One entry line -> `[id, kind, affix, group, level, weightKey, weightVal, modTags, lines, trade, tags, nodeType, rolls]`. @param {string} line @param {string} file */
const modRow = (line, file) => {
  const id = /^\s*\["([^"]+)"\]\s*=\s*/.exec(line);
  const parsed = parseLua(
    line
      .slice(id?.[0].length ?? 0)
      .trim()
      .replace(/,$/, ''),
  );
  if (id === null || !isTable(parsed)) {
    throw new Error('not an `["id"] = { ... }` entry');
  }
  const f = fieldsOf(parsed);
  const type = f.get('type');
  const kind = KINDS[typeof type === 'string' ? type : '?'] ?? '';
  const defect = rowDefect(f, kind, file === 'ModCorrupted' ? ['C', 'X'] : ['P', 'S', '?']);
  const lines = strings(parsed);
  if (defect !== null || lines.length === 0) {
    throw new Error(defect ?? 'no stat line');
  }
  const weightVal = f.get('weightVal');
  const vals = isTable(weightVal) ? weightVal.list.map(Number) : [];
  const node = f.get('nodeType');
  return /** @type {unknown[]} */ ([
    id[1],
    kind,
    f.get('affix') ?? '',
    f.get('group') ?? '',
    f.get('level'),
    strings(f.get('weightKey')),
    vals,
    strings(f.get('modTags')),
    lines,
    tradeOf(f.get('tradeHashes')),
    strings(f.get('tags')),
    typeof node === 'number' ? node : null,
    vals.some((v) => v > 0) ? 1 : 0,
  ]);
};

/** One PoB2 table -> rows; an entry in another layout is named, never thins the table. @param {string} lua @param {string} file */
export const readModFile = (lua, file) => {
  /** @type {string[]} */ const errors = [];
  /** @type {unknown[][]} */ const rows = [];
  const seen = new Set();
  for (const line of lf(lua)
    .split('\n')
    .filter((l) => /^\s*\["[^"]+"\]\s*=\s*\{/.test(l))) {
    try {
      const row = modRow(line, file);
      if (seen.has(row[0])) {
        throw new Error('an id the file already used');
      }
      seen.add(row[0]);
      rows.push(row);
    } catch (e) {
      errors.push(`${file}.lua: ${line.trim().slice(0, 60)}: ${messageOf(e)}`);
    }
  }
  return { rows, errors };
};

// ------------------------------------------------------------------ Bases files

/** @param {string} kind @returns {(v: LuaValue) => unknown} */
const scalarOf = (kind) => (v) => {
  if (typeof v !== kind) {
    throw new Error(`not a ${kind}`);
  }
  return v;
};
/** @param {boolean} keyed @returns {(v: LuaValue) => unknown} */
const tableOf = (keyed) => (v) => {
  if (!isTable(v) || (keyed ? v.list : v.keyed).length > 0) {
    throw new Error(keyed ? 'not a keyed table' : 'not a list');
  }
  return keyed ? plain(v) : v.list.map(plain);
};
/** @param {LuaValue} v */
const tagsOf = (v) => {
  const t = tableOf(true)(v);
  const notTrue = Object.entries(rec(t)).find(([, x]) => x !== true);
  if (notTrue !== undefined) {
    throw new Error(`tag "${notTrue[0]}" is not true`);
  }
  return Object.keys(rec(t));
};
/** A list of lists, `{ { }, }` on Hook Axe included. @param {LuaValue} v */
const listOfLists = (v) => {
  tableOf(false)(v);
  return isTable(v) ? v.list.map(tableOf(false)) : [];
};
/** A field's reader; `implicit` fills the row key `implicits`. @type {Readonly<Record<string, (v: LuaValue) => unknown>>} */
const READ = Object.freeze({
  // PoB2 875a23c7 keys an entry by its metadata path and names it here; an older entry's key is its name.
  name: scalarOf('string'),
  type: scalarOf('string'),
  subType: scalarOf('string'),
  tags: tagsOf,
  implicit: (/** @type {LuaValue} */ v) => String(scalarOf('string')(v)).split('\n'),
  implicitModTypes: listOfLists,
  req: tableOf(true),
  hidden: scalarOf('boolean'),
  ...Object.fromEntries(NUMBER_FIELDS.map((k) => [k, scalarOf('number')])),
  ...Object.fromEntries(OBJECT_FIELDS.map((k) => [k, tableOf(true)])),
  variantList: tableOf(false),
  grantedSkillsHaveNoReservation: scalarOf('boolean'),
});

const OPEN_RE = /^itemBases\["((?:[^"\\]|\\.)*)"\]\s*=\s*\{\s*$/;

/** One `\tfield = value,` line -> its row key and value. @param {string} line */
const baseField = (line) => {
  const m = /^\t([A-Za-z_]\w*) = (.*),$/.exec(line);
  if (m === null) {
    throw new Error(`no "\\tfield = value," line: ${JSON.stringify(line.slice(0, 60))}`);
  }
  const field = m[1] ?? '';
  const reader = READ[field];
  if (reader === undefined) {
    throw new Error(`field "${field}" is not one the reader knows`);
  }
  return [field === 'implicit' ? 'implicits' : field, reader(parseLua(m[2] ?? ''))];
};

/** One entry from its open line to its `}` line. @param {string[]} lines @param {string} name @param {string} file */
const baseRow = (lines, name, file) => {
  /** @type {Record<string, unknown>} */
  const row = Object.fromEntries(BASE_KEYS.map((k) => [k, null]));
  Object.assign(row, { name, file, hidden: false, implicits: [] });
  /** @type {string[]} */ const bad = [];
  for (const line of lines) {
    try {
      const [key, value] = baseField(line);
      row[String(key)] = value;
    } catch (e) {
      bad.push(messageOf(e));
    }
  }
  bad.push(...REQUIRED.filter((f) => row[f] === null).map((f) => `missing ${f}`));
  return { row, bad };
};

/** One PoB2 Bases file -> rows; a line in another layout is named, never thins the table. @param {string} lua @param {string} file */
export const readBasesFile = (lua, file) => {
  const lines = lf(lua).split('\n');
  /** @type {Record<string, unknown>[]} */ const rows = [];
  /** @type {string[]} */ const errors = [];
  lines.forEach((line, n) => {
    const open = OPEN_RE.exec(line);
    if (open === null) {
      return;
    }
    const name = (open[1] ?? '').replace(/\\(.)/g, '$1');
    const end = lines.findIndex((l, k) => k > n && (l === '}' || OPEN_RE.test(l)));
    const read = baseRow(lines.slice(n + 1, end === -1 ? lines.length : end), name, file);
    const bad =
      end === -1 || lines[end] !== '}'
        ? [...read.bad, 'the entry does not close on a "}" line']
        : read.bad;
    errors.push(...bad.map((b) => `${name} (${file}): ${b}`));
    rows.push(...(bad.length === 0 ? [read.row] : []));
  });
  const entries = lines.filter((l) => l.startsWith('itemBases[')).length;
  if (entries !== rows.length && errors.length === 0) {
    errors.push(
      `${file}.lua: ${String(entries)} itemBases lines, ${String(rows.length)} entries read`,
    );
  }
  return { rows, errors };
};

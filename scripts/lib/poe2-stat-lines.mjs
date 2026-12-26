// A game stat description -> EE2's matchers (S6 R14, amended 13.12.2026): the port of vendor/ee2/dataParser/src/stores/helpers (description.py, hash_computer.py) over PoB2's exported StatDescriptions. Exports hashOf, describedStats, matchersOf.
import { Buffer } from 'node:buffer';

import { parseLua } from './poe2-lua.mjs';

/** @typedef {{ limit: [string | number, string | number] | null, handlers: string[], text: string }} StatLine */
/** @typedef {{ ids: string[], lines: StatLine[] }} StatDescription */
/** @typedef {{ string: string, negate?: true, value?: number }} Matcher */

const M = 0x5bd1e995;
/** MurmurHash2, 32 bit. @param {Buffer} bytes @param {number} seed */
const murmur2 = (bytes, seed) => {
  let h = (seed ^ bytes.length) >>> 0;
  let i = 0;
  for (; bytes.length - i >= 4; i += 4) {
    let k = Math.imul(bytes.readUInt32LE(i), M);
    k = Math.imul(k ^ (k >>> 24), M);
    h = Math.imul(h, M) ^ k;
  }
  if (i < bytes.length) {
    for (let j = bytes.length - 1; j >= i; j--) {
      h ^= (bytes[j] ?? 0) << (8 * (j - i));
    }
    h = Math.imul(h, M);
  }
  h ^= h >>> 13;
  h = Math.imul(h, M);
  return (h ^ (h >>> 15)) >>> 0;
};

/** The number in a trade id (`explicit.stat_<hash>`) of a description's stat ids. @param {readonly string[]} ids */
export const hashOf = (ids) => {
  const words = Buffer.alloc(ids.length * 4);
  ids.forEach((id, i) => {
    words.writeUInt32LE(murmur2(Buffer.from(id), 0xc58f1a7b), i * 4);
  });
  return murmur2(words, 0x02312233);
};

/** @typedef {import('./poe2-lua.mjs').LuaValue} LuaValue */
/** @param {LuaValue | undefined} v @returns {Map<string, LuaValue>} */
const fields = (v) => new Map(typeof v === 'object' ? v.keyed : []);
/** @param {LuaValue | undefined} v */
const valuesOf = (v) => (typeof v === 'object' ? v.keyed.map(([, x]) => x) : []);
/** @param {LuaValue | undefined} v */
const scalar = (v) => (typeof v === 'number' || typeof v === 'string' ? v : '');

/** @param {LuaValue} entry @returns {StatLine} */
const lineOf = (entry) => {
  const line = fields(entry);
  const first = fields(valuesOf(line.get('limit'))[0]);
  return {
    limit: first.size === 0 ? null : [scalar(first.get('1')), scalar(first.get('2'))],
    handlers: valuesOf(entry)
      .map((v) => fields(v).get('k'))
      .filter((k) => typeof k === 'string'),
    text: String(scalar(line.get('text'))),
  };
};

/** PoB2's stat_descriptions.lua by trade hash. @param {string} lua @returns {Map<number, StatDescription>} */
export const describedStats = (lua) => {
  /** @type {Map<number, StatDescription>} */ const out = new Map();
  for (const entry of valuesOf(parseLua(lua.slice(lua.indexOf('{')).trim()))) {
    const block = fields(entry);
    const ids = valuesOf(block.get('stats')).map(String);
    if (ids.length > 0) {
      out.set(hashOf(ids), { ids, lines: valuesOf(block.get('1')).map(lineOf) });
    }
  }
  return out;
};

/** description.py parse_value: the roll a line with no number stands for, by the first stat's limit. */
const VALUES = Object.freeze({
  '!|0': 0,
  '100|#': 100,
  '#|-100': -100,
  '2147483646|#': 2147483646,
  '101|#': 100,
  '#|1': 1,
  '99|100': 100,
  '10|19': 1,
  '10|#': 10,
  '15|24': 1,
  '99|#': 100,
  '5|#': 1,
});

/** @param {StatLine} line @returns {number | undefined} */
const valueOf = ({ limit }) =>
  limit !== null && limit[0] === limit[1] && typeof limit[0] === 'number'
    ? limit[0]
    : /** @type {Record<string, number | undefined>} */ (VALUES)[(limit ?? []).join('|')];

/** A description text in EE2's form: `#` for a roll, no leading plus. @param {string} text */
const matcherText = (text) =>
  text
    .replace(/\{\d*(?::[^}]+)?\}/g, '#')
    .replace(/ \n/g, '\n')
    .replace(/^\+/, '');

/** clean_up_ndjson's order: plain, negated, fixed, the shorter first. @param {Matcher} m */
const rank = (m) => {
  const plain = m.value === undefined ? 0 : 2;
  return m.negate === true ? 1 : plain;
};

/**
 * description.py parse_description: each line's text, `negate` where the game prints the roll with its sign turned
 * ("reduced"), `value` where the line fixes it; `dp` where the game shows decimals.
 * @param {StatDescription} description @returns {{ matchers: Matcher[], dp: boolean }}
 */
export const matchersOf = ({ lines }) => {
  /** @type {Matcher[]} */ let matchers = [];
  let dp = false;
  for (const line of lines) {
    const string = matcherText(line.text);
    const value = valueOf(line);
    const negated =
      line.handlers.some((k) => k.includes('negate')) || line.limit?.join('|') === '#|-1';
    dp ||= line.handlers.some(
      (k) =>
        k.includes('divide_by_one_hundred') ||
        k.includes('divide_by_ten_1dp') ||
        (k.includes('per_minute_to_per_second') && !string.includes('%')),
    );
    // A later line of the same text wins, as upstream; a text both signs print shows the roll as it is.
    const turned = negated && !matchers.some((m) => m.string === string && m.negate !== true);
    matchers = [
      ...matchers.filter((m) => m.string !== string),
      { string, ...(value === undefined ? {} : { value }), ...(turned ? { negate: true } : {}) },
    ];
  }
  return {
    matchers: matchers.toSorted((a, b) =>
      rank(a) === rank(b) ? a.string.length - b.string.length : rank(a) - rank(b),
    ),
    dp,
  };
};

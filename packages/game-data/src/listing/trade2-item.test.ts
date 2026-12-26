// @layer unit. S12b R26, E-S12b-20: the recorded fetch rows parse by the strict schema, pair with their item texts and carry only scrubbed account members.
import { createHash } from 'node:crypto';
import { readFixture } from '@exile-workbench/config/testing';
import { parseJsonText } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseListingRow, Trade2ItemSchema } from './trade2-item.ts';

const DIR = 'packages/game-data/test/fixtures/poe2/listings';

type PairSource = {
  readonly name: string;
  readonly fetchSha: string;
  readonly textSha: string;
  readonly shape: readonly string[];
};

const shaOf = (text: string): string => createHash('sha256').update(text).digest('hex');

const field = (block: string, label: string): string => {
  const hit = new RegExp(`^- ${label}: \`([0-9a-f]{64})\`$`, 'm').exec(block);
  if (hit?.[1] === undefined) {
    throw new Error(`SOURCE.md: no ${label} in ${block.slice(0, 40)}`);
  }
  return hit[1];
};

const sources = (): PairSource[] =>
  readFixture(`${DIR}/SOURCE.md`)
    .split('\n### ')
    .slice(1)
    .map((block) => {
      const shape = /```shape\n([\s\S]*?)\n```/.exec(block)?.[1];
      if (shape === undefined) {
        throw new Error('SOURCE.md: a pair without its shape list');
      }
      return {
        name: block.slice(0, block.indexOf('\n')),
        fetchSha: field(block, 'fetch sha256'),
        textSha: field(block, 'text sha256'),
        shape: shape.split('\n'),
      };
    });

const PAIRS = sources();
const fetchText = (p: PairSource): string => readFixture(`${DIR}/${p.name}.fetch.json`);
const itemText = (p: PairSource): string => readFixture(`${DIR}/${p.name}.txt`);
const jsonOf = (text: string): unknown => {
  const json = parseJsonText(text);
  if (!json.ok) {
    throw new Error(json.error);
  }
  return json.value;
};
const rowOf = (p: PairSource): unknown => jsonOf(fetchText(p));

const MOD_KEYS = ['implicitMods', 'explicitMods'] as const;
const byText = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};
// GGG's `[ref|shown]` markup reads as the shown text, `[word]` as the word.
const shown = (s: string): string =>
  s
    .split('[')
    .map((part, i) => {
      const end = part.indexOf(']');
      return i === 0 || end < 0
        ? part
        : (part.slice(0, end).split('|').at(-1) ?? '') + part.slice(end + 1);
    })
    .join('');
// The advanced text's roll ranges and section suffixes are not on the listing.
const plain = (s: string): string =>
  s
    .replace(/\([\d.+-]+\)/g, '')
    .replace(/ \((implicit|rune|enchant|crafted|desecrated|fractured)\)$/, '');

const textFacts = (text: string) => {
  const lines = text.split(/\r?\n/);
  const rarity = (lines[1] ?? '').replace('Rarity: ', '');
  const named = rarity === 'Rare' || rarity === 'Unique';
  const mods: string[] = [];
  let inMod = false;
  for (const line of lines) {
    if (line.startsWith('{')) {
      inMod = true;
    } else if (line === '--------') {
      inMod = false;
    } else if (inMod) {
      mods.push(plain(line));
    }
  }
  return {
    rarity,
    name: named ? (lines[2] ?? '') : '',
    base: named ? (lines[3] ?? '') : (lines[2] ?? ''),
    mods: mods.toSorted(byText),
  };
};

const rowFacts = (row: Extract<ReturnType<typeof parseListingRow>, { ok: true }>['value']) => ({
  rarity: row.item.rarity,
  name: row.item.name,
  base: row.item.typeLine,
  mods: MOD_KEYS.flatMap((k) => (row.item[k] ?? []).map((m) => shown(m.description))).toSorted(
    byText,
  ),
});

const typeOf = (v: unknown): string => {
  if (v === null) {
    return 'null';
  }
  return Array.isArray(v) ? 'array' : typeof v;
};

const shapeOf = (v: unknown, path: string, out: Set<string>): Set<string> => {
  if (path !== '') {
    out.add(`${path} ${typeOf(v)}`);
  }
  if (Array.isArray(v)) {
    for (const e of v) {
      shapeOf(e, `${path}[]`, out);
    }
  } else if (v !== null && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      shapeOf(x, path === '' ? k : `${path}.${k}`, out);
    }
  }
  return out;
};

/** Every string member of the row with its key, at any depth. */
const stringMembers = (v: unknown, out: [string, string][] = []): [string, string][] => {
  if (Array.isArray(v)) {
    for (const e of v) {
      stringMembers(e, out);
    }
  } else if (v !== null && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === 'string') {
        out.push([k, x]);
      } else {
        stringMembers(x, out);
      }
    }
  }
  return out;
};

// S1's recorded fetch answers (scrubbed per S1 R10): live rows of other sellers, `status: any` and online.
const S1_FETCH = 'packages/contracts/fixtures/trade2/f';
const BodySchema = z.looseObject({ result: z.array(z.unknown()) });
const RecordedSchema = z.looseObject({ body: z.union([z.string(), BodySchema]) });

const SCRUBBED = {
  lastCharacterName: /^Seller\d+Char$/,
  whisper: /^fixture whisper$/,
  whisper_token: /^fixture-token$/,
  hideout_token: /^fixture-token$/,
} as const;

describe('trade2 item', () => {
  it("every pair's fetch row parses with Trade2ItemSchema, an unknown member fails naming its path, every SOURCE.md row's sha256 equals the original row it names, and every pair holds the item text whose name, base and mod lines equal its fetch row's", () => {
    expect(PAIRS.length).toBeGreaterThanOrEqual(8);
    for (const pair of PAIRS) {
      expect(shaOf(fetchText(pair)), pair.name).toBe(pair.fetchSha);
      expect(shaOf(itemText(pair)), pair.name).toBe(pair.textSha);
      const parsed = parseListingRow(rowOf(pair));
      if (!parsed.ok) {
        throw new Error(`${pair.name}: ${parsed.error.path} ${parsed.error.message}`);
      }
      expect(Trade2ItemSchema.safeParse(parsed.value.item).success, pair.name).toBe(true);
      expect(rowFacts(parsed.value), pair.name).toEqual(textFacts(itemText(pair)));
    }
    const [first] = PAIRS;
    if (first === undefined) {
      throw new Error('no pair');
    }
    const planted = jsonOf(fetchText(first).replace('"item":{', '"item":{"unseen":1,'));
    const refused = parseListingRow(planted);
    expect(refused.ok).toBe(false);
    expect(refused.ok ? null : refused.error.path).toBe('item.unseen');
  });

  it("in every fetch row each account name reads Seller<N>#<4 digits>, each lastCharacterName Seller<N>Char, each whisper fixture whisper, each whisper_token and hideout_token fixture-token, and no other member's presence or type differs from the SOURCE.md shape list", () => {
    for (const pair of PAIRS) {
      const row = rowOf(pair);
      const parsed = parseListingRow(row);
      expect(parsed.ok ? (parsed.value.listing.account?.name ?? '') : '', pair.name).toMatch(
        /^Seller\d+#\d{4}$/,
      );
      for (const [key, value] of stringMembers(row)) {
        const rule = Object.entries(SCRUBBED).find(([name]) => name === key)?.[1];
        if (rule !== undefined) {
          expect(value, `${pair.name} ${key}`).toMatch(rule);
        }
      }
      expect([...shapeOf(row, '', new Set())].toSorted(byText), pair.name).toEqual([...pair.shape]);
    }
  });

  it("S1's scrubbed fetch-online and fetch-any rows parse: only item is strict, so a listing with online an object, false or null, a whisper, a lastCharacterName and no fee or hideout_token passes", () => {
    const rows = ['fetch-online', 'fetch-any'].flatMap((name) => {
      const recorded = RecordedSchema.parse(jsonOf(readFixture(`${S1_FETCH}/${name}.json`)));
      const body = typeof recorded.body === 'string' ? jsonOf(recorded.body) : recorded.body;
      return BodySchema.parse(body).result;
    });
    expect(rows).toHaveLength(20);
    const refusals = rows.flatMap((row) => {
      const parsed = parseListingRow(row);
      return parsed.ok ? [] : [`${parsed.error.path}: ${parsed.error.message}`];
    });
    expect(refusals).toEqual([]);
  });
});

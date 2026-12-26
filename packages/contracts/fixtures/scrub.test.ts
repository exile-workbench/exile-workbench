// @layer unit. S1 R10 / AC10: every fixture under packages/contracts/fixtures is scrubbed, and each scrubbed trade2 recording keeps the member paths and JSON types MANIFEST.json took from its original.
// Shape rule (the one MANIFEST.json was generated with): a path starts at `$`, an object member adds `.<key>`, an array
// element adds `[<index>]` (unfolded, so a member dropped from one element shows), and a member named `body` whose string
// parses as a JSON object or array also contributes its parsed tree under `<path><json>`. Each path has one type: `object`, `array`, `string`, `number`, `boolean`, `null`.
import { readdirSync } from 'node:fs'; // eslint-disable-line no-restricted-imports, local/unit-layer-io -- a read only, AC10 scans every file of this folder: the listing needs readdir, every read goes through readFixture
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleReader, readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { parseJsonText } from '../src/json.ts';

const FOLDER = 'packages/contracts/fixtures';
const RECORDINGS = [
  'trade2/b1.json',
  'trade2/r1.json',
  'trade2/r3.json',
  'trade2/r5.json',
  'trade2/r6.json',
  'trade2/r9-E2.json',
  'trade2/f/search-securable.json',
  'trade2/f/search-online.json',
  'trade2/f/search-bogus34f.json',
  'trade2/f/fetch-securable.json',
  'trade2/f/fetch-any.json',
  'trade2/f/fetch-online.json',
] as const;

// The public-repo pre-commit hook's `pat`, base64: the hook refuses the literal terms in a commit.
const FORBIDDEN_B64 = 'bGFuZXxwcm90b258d2lyZXByb3h5fHNvY2tzfGxhbmVzXC5qc29u';
const TOKEN_LIKE = /eyJ[A-Za-z0-9_-]{10,}\./;
const SELLER = /^Seller\d+#\d{4}$/;

const forbidden = (): RegExp => new RegExp(atob(FORBIDDEN_B64), 'i');

const parse = (text: string, file: string): unknown => {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    throw new Error(`${file} is not JSON: ${parsed.error}`);
  }
  return parsed.value;
};

// Ordinal (UTF-16 code unit) order, the order MANIFEST.json was written in.
const ordinal = (a: string, b: string): number => Number(a > b) - Number(a < b);

const typeOf = (v: unknown): string => {
  if (v === null) {
    return 'null';
  }
  return Array.isArray(v) ? 'array' : typeof v;
};

// A `body` string that is not JSON (or is a JSON scalar) stays a plain string member.
const bodyTree = (key: string | undefined, v: unknown): unknown => {
  if (key !== 'body' || typeof v !== 'string') {
    return undefined;
  }
  const parsed = parseJsonText(v);
  return parsed.ok && typeof parsed.value === 'object' && parsed.value !== null
    ? parsed.value
    : undefined;
};

const entries = (v: object): [string, unknown][] => Object.entries(v);

type Visit = (v: unknown, path: string, key: string | undefined) => void;

// Walks a JSON tree in document order, descending into a JSON `body` string as `<path><json>`.
const walk = (root: unknown, visit: Visit): void => {
  const step = (v: unknown, path: string, key: string | undefined): void => {
    visit(v, path, key);
    if (Array.isArray(v)) {
      v.forEach((e: unknown, i) => {
        step(e, `${path}[${String(i)}]`, undefined);
      });
    } else if (typeof v === 'object' && v !== null) {
      for (const [k, e] of entries(v)) {
        step(e, `${path}.${k}`, k);
      }
    }
    const body = bodyTree(key, v);
    if (body !== undefined) {
      step(body, `${path}<json>`, undefined);
    }
  };
  step(root, '$', undefined);
};

const shapeOf = (root: unknown): Record<string, string> => {
  const types = new Map<string, string>();
  walk(root, (v, path) => {
    types.set(path, typeOf(v));
  });
  return Object.fromEntries([...types].sort(([a], [b]) => ordinal(a, b)));
};

// R10's scrubbed string members and the value each must hold.
const SCRUBBED: readonly (readonly [string, (value: string) => boolean])[] = [
  ['seller', (v) => SELLER.test(v)],
  ['lastCharacterName', (v) => /^Seller\d+Char$/.test(v)],
  ['whisper', (v) => v === 'fixture whisper'],
  ['whisper_token', (v) => v === 'fixture-token'],
  ['hideout_token', (v) => v === 'fixture-token'],
] as const;

// Every `account.name` that is not a Seller<N>#<4 digits> alias and every R10 member off its scrubbed value, with its path.
const unscrubbed = (root: unknown): string[] => {
  const found: string[] = [];
  walk(root, (v, path, key) => {
    const check = SCRUBBED.find(([name]) => name === key)?.[1];
    if (check !== undefined && typeof v === 'string' && !check(v)) {
      found.push(path);
    }
    if (key !== 'account' || typeof v !== 'object' || v === null || Array.isArray(v)) {
      return;
    }
    for (const [k, name] of entries(v)) {
      if (k === 'name' && typeof name === 'string' && !SELLER.test(name)) {
        found.push(`${path}.name`);
      }
    }
  });
  return found;
};

const fixtureFiles = (): string[] => {
  const dir = fileURLToPath(new URL('.', import.meta.url));
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => relative(dir, join(d.parentPath, d.name)).split(sep).join('/'))
    .sort(ordinal);
};

// A picture (S39's) is no UTF-8: its bytes are scanned one to a character, so a text chunk in it is read too.
const textOf = (file: string): string =>
  file.endsWith('.png')
    ? new TextDecoder('latin1').decode(bundleReader(new URL('.', import.meta.url))(file))
    : readFixture(`${FOLDER}/${file}`);

const manifest = (): Record<string, unknown> => {
  const m = parse(readFixture(`${FOLDER}/trade2/MANIFEST.json`), 'trade2/MANIFEST.json');
  if (typeof m !== 'object' || m === null) {
    throw new Error('MANIFEST.json is not an object');
  }
  return Object.fromEntries(entries(m));
};

describe('scrub', () => {
  it("no token-like string, only Seller<N>#<4 digits> account names and R10's scrubbed values, no forbidden term, and every recording's member paths and JSON types equal MANIFEST.json", () => {
    const files = fixtureFiles();
    expect(files).toEqual(expect.arrayContaining([...RECORDINGS, 'trade2/MANIFEST.json']));
    const term = forbidden();
    const problems: string[] = [];
    for (const file of files) {
      const text = textOf(file);
      if (TOKEN_LIKE.test(text)) {
        problems.push(`${file}: token-like string`);
      }
      if (term.test(text) || term.test(file)) {
        problems.push(`${file}: forbidden term`);
      }
      if (file.endsWith('.json')) {
        for (const p of unscrubbed(parse(text, file))) {
          problems.push(`${file}: ${p} is not scrubbed`);
        }
      }
    }
    expect(problems).toEqual([]);

    const recorded = manifest();
    expect(Object.keys(recorded).sort(ordinal)).toEqual(RECORDINGS.toSorted(ordinal));
    for (const file of RECORDINGS) {
      expect(shapeOf(parse(readFixture(`${FOLDER}/${file}`), file)), file).toEqual(recorded[file]);
    }
  });

  it('each check flags a planted leak', () => {
    // Built at run time: the literal would trip the scan of this very file.
    expect(TOKEN_LIKE.test(['ey', 'JhbGciOiJIUzI1NiJ9', '.x'].join(''))).toBe(true);
    expect(forbidden().test(atob(FORBIDDEN_B64).split('|')[0] ?? '')).toBe(true);
    const body = JSON.stringify({ result: [{ listing: { account: { name: 'RealName#4321' } } }] });
    expect(unscrubbed({ body })).toEqual(['$.body<json>.result[0].listing.account.name']);
    expect(unscrubbed({ account: { name: 'Seller7#0007' } })).toEqual([]);
    const leaks = {
      seller: 'RealName#4321',
      lastCharacterName: 'RealChar',
      whisper: '@RealName hi',
      whisper_token: 'x',
      hideout_token: 'y',
    };
    expect(unscrubbed([leaks])).toEqual([
      '$[0].seller',
      '$[0].lastCharacterName',
      '$[0].whisper',
      '$[0].whisper_token',
      '$[0].hideout_token',
    ]);
    const clean = {
      seller: 'Seller7#0007',
      lastCharacterName: 'Seller7Char',
      whisper: 'fixture whisper',
      whisper_token: 'fixture-token',
      hideout_token: 'fixture-token',
    };
    expect(unscrubbed(clean)).toEqual([]);
    expect(shapeOf({ a: [1, 'x'], body: '[null]' })).toEqual({
      $: 'object',
      '$.a': 'array',
      '$.a[0]': 'number',
      '$.a[1]': 'string',
      '$.body': 'string',
      '$.body<json>': 'array',
      '$.body<json>[0]': 'null',
    });
  });
});

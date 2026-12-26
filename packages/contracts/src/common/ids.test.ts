// @layer unit. S1 R3 / AC3: recorded ids pass their brands, itemHash equals node:crypto's sha1, and each named bad value fails.
import { createHash } from 'node:crypto';
import { readFixture } from '@exile-workbench/config/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJsonText } from '../json.ts';
import { ChaosSchema, DivineSchema } from './amounts.ts';
import {
  CONTROL_CHARACTERS,
  CONTROL_CHARACTERS_ALL,
  CurrencyIdSchema,
  GameSchema,
  ItemHashSchema,
  LeagueIdSchema,
  ListingIdSchema,
  QueryIdSchema,
} from './ids.ts';
import { itemHash } from './item-hash.ts';

// eslint-disable-next-line sonarjs/hashing -- R3 defines ItemHash as sha1: node:crypto is the reference itemHash is checked against
const nodeSha1 = (text: string): string => createHash('sha1').update(text, 'utf8').digest('hex');

// A trade2 recording's body is JSON text: parse the wrapper, then the body.
const json = (text: string): unknown => {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    throw new Error(`not JSON: ${parsed.error}`);
  }
  return parsed.value;
};

const recordingBody = (file: string): unknown =>
  json(
    z
      .object({ body: z.string() })
      .parse(json(readFixture(`packages/contracts/fixtures/trade2/${file}`))).body,
  );

describe('control characters', () => {
  it('the exported pattern answers alike on two consecutive test calls (no global flag carrying lastIndex); the replace form folds every run', () => {
    const text = 'a\u0007b';

    expect([CONTROL_CHARACTERS.test(text), CONTROL_CHARACTERS.test(text)]).toEqual([true, true]);
    expect('a\u0000b\u0001\u0002c'.replace(CONTROL_CHARACTERS_ALL, ' ')).toBe('a b c');
  });
});

describe('ids', () => {
  it("the recorded league and query ids and itemHash pass and equal node:crypto's sha1, and a comma listing id, a .. league, an upper-case currency, a 39-character hash and Game POE2 or null fail", () => {
    const search = z
      .object({ id: z.string(), result: z.array(z.string()) })
      .parse(recordingBody('b1.json'));
    const leagues = z
      .object({ result: z.array(z.object({ id: z.string() })) })
      .parse(recordingBody('r1.json'));

    expect(QueryIdSchema.safeParse(search.id).success).toBe(true);
    expect(search.result.length).toBeGreaterThan(0);
    expect(search.result.filter((id) => !ListingIdSchema.safeParse(id).success)).toEqual([]);
    expect(leagues.result.map((l) => l.id)).toContain('Forbidden Rites');
    expect(leagues.result.filter((l) => !LeagueIdSchema.safeParse(l.id).success)).toEqual([]);

    const hash = itemHash('Rarity: Rare\n');
    expect(hash).toBe(nodeSha1('Rarity: Rare\n'));
    expect(ItemHashSchema.safeParse(hash).success).toBe(true);

    expect(ListingIdSchema.safeParse('abc,def').success).toBe(false);
    expect(LeagueIdSchema.safeParse('..').success).toBe(false);
    expect(CurrencyIdSchema.safeParse('Divine').success).toBe(false);
    expect(ItemHashSchema.safeParse(hash.slice(0, 39)).success).toBe(false);
    expect(GameSchema.safeParse('POE2').success).toBe(false);
    expect(GameSchema.safeParse(null).success).toBe(false);
  });

  it('itemHash equals node:crypto sha1 on generated text, empty and non-ASCII included', () => {
    expect(itemHash('')).toBe(nodeSha1(''));
    expect(itemHash('Яблуко — 🍎')).toBe(nodeSha1('Яблуко — 🍎'));
    // 55, 56 and 64 bytes sit on the padding edges of one and two blocks.
    for (const size of [55, 56, 63, 64, 65, 119, 120]) {
      expect(itemHash('a'.repeat(size))).toBe(nodeSha1('a'.repeat(size)));
    }
    // Up to 40 code points, lone surrogates included, span one to three blocks. The run is reproducible.
    // Code points, not fc.string's binary unit: building that arbitrary is slow enough to break the unit budget.
    fc.assert(
      fc.property(
        fc
          .array(fc.integer({ min: 0, max: 0x10ffff }), { maxLength: 40 })
          .map((codePoints) => String.fromCodePoint(...codePoints)),
        (text) => itemHash(text) === nodeSha1(text),
      ),
      { numRuns: 200, seed: 20261026 },
    );
    expect(itemHash('a'.repeat(1000))).toBe(nodeSha1('a'.repeat(1000)));
  });

  it('league bounds: empty, ., /, \\, %, a control character and 101 characters fail, 100 characters pass', () => {
    for (const bad of [
      '',
      '.',
      'a/b',
      'a\\b',
      '%2e%2e',
      'Forbidden%20Rites',
      'a\u0000b',
      'a\u007fb',
      'x'.repeat(101),
    ]) {
      expect(LeagueIdSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(LeagueIdSchema.safeParse('x'.repeat(100)).success).toBe(true);
    expect(LeagueIdSchema.safeParse('HC Runes of Aldur').success).toBe(true);
  });

  it('query id, listing id, currency and hash bounds', () => {
    expect(QueryIdSchema.safeParse('').success).toBe(false);
    expect(QueryIdSchema.safeParse('a\nb').success).toBe(false);
    expect(QueryIdSchema.safeParse('q'.repeat(4096)).success).toBe(true);
    expect(QueryIdSchema.safeParse('q'.repeat(4097)).success).toBe(false);
    expect(ListingIdSchema.safeParse('a'.repeat(128)).success).toBe(true);
    expect(ListingIdSchema.safeParse('a'.repeat(129)).success).toBe(false);
    expect(ListingIdSchema.safeParse('').success).toBe(false);
    expect(CurrencyIdSchema.safeParse('yuguls-orb-of-sacrifice').success).toBe(true);
    expect(CurrencyIdSchema.safeParse('c'.repeat(65)).success).toBe(false);
    expect(ItemHashSchema.safeParse('A'.repeat(40)).success).toBe(false);
    expect(GameSchema.safeParse('poe1').success).toBe(true);
  });

  // S19 R11 / AC11 (branch W). Every non-ASCII case is a \u escape, so no editor normalisation can change it.
  it('CurrencyId accepts m\u00f3rrigans-insight, legacy-of-mj\u00f6lner, chaos, \u0131tem and a 64-code-point accented id and refuses Chaos, a b, a_b, the NFD form, \u0441haos, \u03bfrb, orb\u0663, \uff41, \ufb01re, the empty string and 65 code points', () => {
    for (const good of [
      'm\u00f3rrigans-insight',
      'legacy-of-mj\u00f6lner',
      'chaos',
      '\u0131tem',
      '\u00f3'.repeat(64),
    ]) {
      expect(CurrencyIdSchema.safeParse(good).success, JSON.stringify(good)).toBe(true);
    }
    for (const bad of [
      'Chaos',
      'a b',
      'a_b',
      'mo\u0301rrigans-insight',
      '\u0441haos',
      '\u03bfrb',
      'orb\u0663',
      '\uff41',
      '\ufb01re',
      '',
      '\u00f3'.repeat(65),
    ]) {
      expect(CurrencyIdSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('Chaos and Divine are finite and >= 0', () => {
    for (const schema of [ChaosSchema, DivineSchema]) {
      expect(schema.safeParse(0).success).toBe(true);
      expect(schema.safeParse(1.5).success).toBe(true);
      expect(schema.safeParse(-0.01).success).toBe(false);
      expect(schema.safeParse(Number.POSITIVE_INFINITY).success).toBe(false);
      expect(schema.safeParse(Number.NaN).success).toBe(false);
    }
  });
});

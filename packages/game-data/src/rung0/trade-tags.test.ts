// @layer unit. S6 R19, S8 R20: the items table's trade-tagged records in table order and the trade tag to refName map, as EE2's TRADE_TAG_TO_REF builds it.
import { describe, expect, it } from 'vitest';
import { readTradeTagRecords, tradeTagToRefName } from './trade-tags.ts';

const LINES = [
  '{"name": "Orb of Alchemy", "refName": "Orb of Alchemy", "namespace": "ITEM", "tags": [], "tradeTag": "alch"}',
  '{"name": "Prismatic Ring", "refName": "Prismatic Ring", "namespace": "ITEM", "tags": []}',
  '{"name": "Uncut Skill Gem (Level 1)", "refName": "Uncut Skill Gem (Level 1)", "namespace": "ITEM", "tags": [], "tradeTag": "uncut-skill-gem-1"}',
  '{"name": "Uncut Skill Gem (Level 1)", "refName": "Uncut Skill Gem (Level 1) B", "namespace": "ITEM", "tags": [], "tradeTag": "uncut-skill-gem-1"}',
] as const;

describe('trade tags', () => {
  it('keeps every record with a tradeTag in table order and maps each tag to the last record carrying it', () => {
    const logged: string[] = [];
    const read = readTradeTagRecords(`${LINES.join('\r\n')}\r\n`, (l) => logged.push(l));

    expect(logged).toEqual([]);
    expect(read.ok && read.value.map((r) => [r.namespace, r.refName, r.tradeTag])).toEqual([
      ['ITEM', 'Orb of Alchemy', 'alch'],
      ['ITEM', 'Uncut Skill Gem (Level 1)', 'uncut-skill-gem-1'],
      ['ITEM', 'Uncut Skill Gem (Level 1) B', 'uncut-skill-gem-1'],
    ]);
    expect(read.ok && Object.fromEntries(tradeTagToRefName(read.value))).toEqual({
      alch: 'Orb of Alchemy',
      'uncut-skill-gem-1': 'Uncut Skill Gem (Level 1) B',
    });
  });

  // S19 R13 (branch W). Non-ASCII text is written as \u escapes, so no editor normalisation can change it.
  it('a tagged line whose tag is not NFC, or holds a Cyrillic letter, refuses the table naming its line', () => {
    const cyrillic = readTradeTagRecords(
      `${LINES[0]}\n{"name": "Chaos", "refName": "Chaos", "namespace": "ITEM", "tags": [], "tradeTag": "\u0441haos"}\n`,
      () => undefined,
    );
    const nfd = readTradeTagRecords(
      `${LINES[0]}\n{"name": "M\u00f3rrigan's Insight", "refName": "M\u00f3rrigan's Insight", "namespace": "GEM", "tags": [], "tradeTag": "mo\u0301rrigans-insight"}\n`,
      () => undefined,
    );

    expect(cyrillic.ok ? '' : cyrillic.error).toMatch(/^items\.ndjson line 2: tradeTag: /);
    expect(nfd.ok ? '' : nfd.error).toMatch(/^items\.ndjson line 2: tradeTag: /);
  });

  it('reads the accented lineage-gem tags as records beside a good one, in table order, with no log line', () => {
    const logged: string[] = [];
    const read = readTradeTagRecords(
      [
        '{"name": "M\u00f3rrigan\'s Insight", "refName": "M\u00f3rrigan\'s Insight", "namespace": "GEM", "tags": [], "tradeTag": "m\u00f3rrigans-insight"}',
        LINES[0],
        '{"name": "Legacy of Mj\u00f6lner", "refName": "Legacy of Mj\u00f6lner", "namespace": "ITEM", "tags": [], "tradeTag": "legacy-of-mj\u00f6lner"}',
      ].join('\n'),
      (l) => logged.push(l),
    );

    expect(read.ok && read.value.map((r) => [r.namespace, r.refName, r.tradeTag])).toEqual([
      ['GEM', "M\u00f3rrigan's Insight", 'm\u00f3rrigans-insight'],
      ['ITEM', 'Orb of Alchemy', 'alch'],
      ['ITEM', 'Legacy of Mj\u00f6lner', 'legacy-of-mj\u00f6lner'],
    ]);
    expect(logged).toEqual([]);
  });

  it('refuses a table whose only tagged line holds the NFD form of m\u00f3rrigans-insight, never answering empty', () => {
    const read = readTradeTagRecords(
      `${LINES[1]}\n{"name": "M\u00f3rrigan's Insight", "refName": "M\u00f3rrigan's Insight", "namespace": "GEM", "tags": [], "tradeTag": "mo\u0301rrigans-insight"}\n`,
      () => undefined,
    );

    expect(read.ok ? '' : read.error).toMatch(/^items\.ndjson line 2: tradeTag: /);
  });

  it('refuses a table whose every tagged line is no record, naming the first line number', () => {
    const read = readTradeTagRecords(
      `${LINES[1]}\n{"refName": "Broken", "tradeTag": 7}\n`,
      () => undefined,
    );

    expect(read.ok).toBe(false);
    expect(read.ok ? '' : read.error).toMatch(/^items\.ndjson line 2: /);
  });
});

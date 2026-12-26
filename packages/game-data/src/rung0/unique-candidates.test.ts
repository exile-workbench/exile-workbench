// @layer unit. S6 R17: the uniques an unidentified unique can be, in table order, one per refName, at most 20, and the pick among them.
import { describe, expect, it } from 'vitest';
import { readUniqueRecords, uniqueCandidates } from './unique-candidates.ts';

const record = (refName: string, base: string): string =>
  `{"name": "${refName}", "refName": "${refName}", "namespace": "UNIQUE", "unique": {"base": "${base}"}, "tags": []}`;

// items.ndjson's shape: the base record, its uniques in table order (one twice, as a variant would be), another base's.
const TABLE = [
  '{"name": "Heavy Belt", "refName": "Heavy Belt", "namespace": "ITEM", "tags": [], "craftable": {"category": "Belt"}}',
  record('Headhunter', 'Heavy Belt'),
  record('Waistgate', 'Heavy Belt'),
  record("Coward's Legacy", 'Mail Belt'),
  record('Waistgate', 'Heavy Belt'),
  record("Zerphi's Genesis", 'Heavy Belt'),
  '{"name": "Odd", "refName": "Odd", "namespace": "ITEM", "unique": {"base": "Heavy Belt"}, "tags": []}',
].join('\r\n');

const records = () => {
  const read = readUniqueRecords(`${TABLE}\r\n`, () => undefined);
  if (!read.ok) {
    throw new Error(read.error);
  }
  return read.value;
};

const HEAVY = { base: 'Heavy Belt', category: 'Belt', unidUnique: null } as const;

describe('unique candidates', () => {
  it('table order, deduplicated by refName, at most 20 with the more-uniques warning, one candidate taken, several answer unique-candidates, a pick outside them is bad-request with the old text, none is not-ported', () => {
    // Several, no pick: the names in table order, once each, the ITEM record left out.
    expect(uniqueCandidates(HEAVY, records())).toEqual({
      ok: true,
      value: {
        kind: 'unique-candidates',
        base: 'Heavy Belt',
        names: ['Headhunter', 'Waistgate', "Zerphi's Genesis"],
        warnings: [],
      },
    });
    // A pick among them is taken.
    expect(uniqueCandidates({ ...HEAVY, unidUnique: 'Waistgate' }, records())).toEqual({
      ok: true,
      value: { kind: 'taken', refName: 'Waistgate', warnings: [] },
    });
    // A pick outside them: bad-request with the old text.
    expect(uniqueCandidates({ ...HEAVY, unidUnique: 'Mageblood' }, records())).toEqual({
      ok: false,
      error: {
        reason: 'bad-request',
        error:
          'unidUnique "Mageblood" is not one of the uniques of Heavy Belt: Headhunter, Waistgate, Zerphi\'s Genesis',
      },
    });
    // One candidate is the item, with no pick.
    expect(
      uniqueCandidates({ base: 'Mail Belt', category: 'Belt', unidUnique: null }, records()),
    ).toEqual({ ok: true, value: { kind: 'taken', refName: "Coward's Legacy", warnings: [] } });
    // None: the base alone is not the item.
    expect(
      uniqueCandidates({ base: 'Leather Belt', category: 'Belt', unidUnique: null }, records()),
    ).toEqual({
      ok: false,
      error: { reason: 'not-ported', error: 'item kind not ported: Unidentified Unique Belt' },
    });

    // Over 20: the first 20 in table order and the warning naming the rest.
    const many = Array.from({ length: 23 }, (_, i) => ({
      refName: `Unique ${String(i + 1)}`,
      base: 'Gold Ring',
    }));
    const ring = uniqueCandidates({ base: 'Gold Ring', category: 'Ring', unidUnique: null }, many);
    expect(ring.ok && ring.value.kind === 'unique-candidates' && ring.value.names).toEqual(
      many.slice(0, 20).map((r) => r.refName),
    );
    expect(ring.ok && ring.value.warnings).toEqual(['3 more uniques roll on the base']);
    // A pick past the first 20 is not among them.
    expect(
      uniqueCandidates({ base: 'Gold Ring', category: 'Ring', unidUnique: 'Unique 21' }, many).ok,
    ).toBe(false);
    expect(
      uniqueCandidates({ base: 'Gold Ring', category: 'Ring', unidUnique: 'Unique 20' }, many),
    ).toEqual({
      ok: true,
      value: { kind: 'taken', refName: 'Unique 20', warnings: ['3 more uniques roll on the base'] },
    });
  });

  it('refuses a named unique that is no record, so a dropped name cannot make another unique of its base the taken one', () => {
    const read = readUniqueRecords(
      [
        record('Ring A', 'Ruby Ring'),
        '{"name": "Ring B", "refName": "Ring B", "namespace": "UNIQUE", "unique": {"base": 7}, "tags": []}',
      ].join('\n'),
      () => undefined,
    );

    expect(read.ok ? '' : read.error).toMatch(/^items\.ndjson line 2: unique\.base: /);
  });

  it('refuses a unique with no refName on a base the pinned table has none on', () => {
    const read = readUniqueRecords(
      `${record('Ring A', 'Ruby Ring')}\n{"namespace": "UNIQUE", "unique": {"base": "Ruby Ring"}, "tags": []}\n`,
      () => undefined,
    );

    expect(read.ok ? '' : read.error).toMatch(/^items\.ndjson line 2: refName: /);
  });

  it('skips a known unique with no refName and logs it once with the count and its key, the others read', () => {
    const logged: string[] = [];
    const read = readUniqueRecords(
      [
        record('Headhunter', 'Heavy Belt'),
        '{"namespace": "UNIQUE", "unique": {"base": "Ring"}, "icon": "%NOT_FOUND%", "tags": []}',
        record('Waistgate', 'Heavy Belt'),
      ].join('\n'),
      (l) => logged.push(l),
    );

    expect(read.ok && read.value.map((r) => r.refName)).toEqual(['Headhunter', 'Waistgate']);
    expect(logged).toEqual([
      'game data: items.ndjson: 1 known unique record(s) skipped: no refName on Ring (line 2)',
    ]);
  });

  it('refuses a table whose every unique line is no record, naming the first line number', () => {
    const read = readUniqueRecords(
      `{"name": "Ring", "refName": "Ring", "namespace": "ITEM"}\n{"refName": "Broken", "unique": 7}\n`,
      () => undefined,
    );

    expect(read.ok).toBe(false);
    expect(!read.ok && read.error).toMatch(/^items\.ndjson line 2: /);
  });
});

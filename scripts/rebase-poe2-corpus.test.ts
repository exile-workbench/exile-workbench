// @layer module. Runbook vendor-repin: rebase-poe2-corpus injects its writers at the corpus tests' anchors (a moved anchor does not run), names changed sections by path and recomputes SOURCE.md hashes.
import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import {
  bodyWriter,
  changedSections,
  corpusWriter,
  rebase,
  refreshHashes,
  testsRan,
} from './rebase-poe2-corpus.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

describe('rebase-poe2-corpus', () => {
  it('names each changed depth-2 section of an expected file', () => {
    const before = [
      '{',
      '  "parsed": {',
      '    "isCorrupted": false,',
      '    "rarity": "Rare"',
      '  },',
      '  "filters": {',
      '    "rarity": {',
      '      "value": "magic"',
      '    }',
      '  }',
      '}',
    ].join('\n');
    const after = before.replace('"magic"', '"nonunique"');

    expect(changedSections(before, after)).toEqual(['filters.rarity']);
    expect(changedSections(before, before)).toEqual([]);
  });

  it('writes each item into its expected file at the anchors of both corpus tests, and refuses a moved anchor', () => {
    const corpus = corpusWriter(
      "import { readdirSync, readFileSync } from 'node:fs';\n  const differ = parts\n",
      'X/expected',
    );
    const body = bodyWriter(
      "import { readdirSync } from 'node:fs';\n      .filter(({ want, got }) => JSON.stringify(want) !== JSON.stringify(got))",
      'X/expected',
    );

    expect(corpus).toContain('j.parsed = parts[0][1]; j.filters = parts[1][1]');
    expect(corpus).toContain('"X/expected/" + name.replace');
    expect(body).toContain('j.rung0.body = c.got.value');
    expect(() => corpusWriter('no anchors here', 'X')).toThrow('anchor not found');
  });

  it('a pass ran only when its JSON report counts an executed test (review W1)', () => {
    expect(testsRan('{"numTotalTests":3,"numPassedTests":2,"numFailedTests":1}')).toBe(true);
    expect(testsRan('{"numTotalTests":0,"numPassedTests":0,"numFailedTests":0}')).toBe(false);
    expect(testsRan('{"numTotalTests":2,"numPassedTests":0,"numFailedTests":0}')).toBe(false);
    expect(testsRan(null)).toBe(false);
  });

  it('a pass whose report shows no executed test does not run, exit 2, and no file is counted rewritten', () => {
    const noTests = () => ['{"numPassedTests":0,"numFailedTests":0}', null];

    expect(rebase(ROOT, noTests)).toBe(2);
  });

  it('an item text with no expected file does not run, exit 2, before any pass starts', () => {
    let started = false;
    const passes = () => {
      started = true;
      return [];
    };

    expect(rebase(ROOT, passes, ['missing-item.txt'])).toBe(2);
    expect(started).toBe(false);
  });

  it('a pass that throws does not run, exit 2', () => {
    expect(
      rebase(ROOT, () => {
        throw new Error('spawn ENOENT');
      }),
    ).toBe(2);
  });

  it('recomputes the sha256 of an expected row and leaves other rows alone', () => {
    const md = [
      '| `expected/a.json` | `contract-fixtures/a.json` | `' + '0'.repeat(64) + '` |',
      '| `items/a.txt` | `contract-fixtures/a.txt` | `' + '1'.repeat(64) + '` |',
    ].join('\n');

    expect(refreshHashes(md, () => 'abc').split('\n')).toEqual([
      '| `expected/a.json` | `contract-fixtures/a.json` | `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad` |',
      '| `items/a.txt` | `contract-fixtures/a.txt` | `' + '1'.repeat(64) + '` |',
    ]);
  });
});

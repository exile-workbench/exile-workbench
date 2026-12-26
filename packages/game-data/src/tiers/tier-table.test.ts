// @layer module. S6 R21, AC19: the tier table reads the generated files once into S4's Poe2TierTable, refuses a short row whole and answers null for an absent file; the committed files equal a rebuild.
import { loadScaledMs, readFixture, spawnTracked } from '@exile-workbench/config/testing';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createTierTable } from './tier-table.ts';

const FIXTURES = 'packages/game-data/test/fixtures/tiers';
const SCRIPT = fileURLToPath(new URL('../../../../scripts/gen-poe2-tiers.mjs', import.meta.url));

/** A reader over fixture files by the loader's relPath, counting reads; an unmapped path is absent. */
const reader = (files: Readonly<Record<string, string>>) => {
  const reads: string[] = [];
  const read = (relPath: string): string | null => {
    reads.push(relPath);
    const file = files[relPath];
    return file === undefined ? null : readFixture(`${FIXTURES}/${file}`);
  };
  return { read, reads };
};

const logger = () => {
  const lines: string[] = [];
  return { log: (line: string) => lines.push(line), lines };
};

const genCheck = async (): Promise<number | null> => {
  const child = spawnTracked(process.execPath, [SCRIPT, '--check'], { stdio: 'ignore' });
  const closed: unknown[] = await once(child, 'close');
  const code = closed[0];
  return typeof code === 'number' ? code : null;
};

describe('tier table', () => {
  it(
    'a row with 3 weight keys and 2 values answers null with one log line, an absent file null with no throw, and gen-poe2-tiers --check on the committed files exits 0',
    async () => {
      const short = reader({
        'data/poe2/mod-tiers.json': 'mod-tiers-short-row.json',
        'data/poe2/bases.json': 'bases.json',
      });
      const shortLog = logger();
      const shortTable = createTierTable(short.read, shortLog.log);
      expect(shortTable()).toBeNull();
      expect(shortTable()).toBeNull();
      expect(shortLog.lines).toHaveLength(1);
      expect(shortLog.lines[0]).toContain('3 weight keys and 2 values');

      const absent = reader({ 'data/poe2/bases.json': 'bases.json' });
      const absentLog = logger();
      expect(createTierTable(absent.read, absentLog.log)()).toBeNull();
      expect(absentLog.lines).toEqual([
        'tier table: data/poe2/mod-tiers.json: unreadable; pricing ranks without tier depth',
      ]);

      expect(await genCheck()).toBe(0);
    },
    loadScaledMs(120_000),
  );

  it('indexes the rolled tables by trade hash, keeps the unshadowed base row and reads each file once', () => {
    const files = reader({
      'data/poe2/mod-tiers.json': 'mod-tiers.json',
      'data/poe2/bases.json': 'bases.json',
    });
    const { log, lines } = logger();
    const tierTable = createTierTable(files.read, log);
    const table = tierTable();
    expect(tierTable()).toBe(table);
    expect(files.reads).toEqual(['data/poe2/mod-tiers.json', 'data/poe2/bases.json']);
    expect(lines).toEqual([]);
    // ModVeiled is no rolled table: neither its row nor its own hash 999 is indexed.
    expect(table?.entries.get('4080418644')).toEqual([
      { keys: ['ring', 'amulet', 'default'], weights: [1, 1, 0] },
      { keys: ['ring', 'default'], weights: [1, 0] },
      { keys: ['jewel', 'default'], weights: [1, 0] },
    ]);
    expect(table?.entries.get('1234')).toEqual([{ keys: ['jewel', 'default'], weights: [1, 0] }]);
    expect(table?.entries.has('999')).toBe(false);
    expect(table?.baseTags).toEqual(
      new Map([
        ['Two-Stone Ring', ['ring', 'default']],
        ['Iron Ring', ['ring', 'default']],
      ]),
    );
  });

  it('a file that is not the generated shape answers null with the path that failed', () => {
    const files = reader({
      'data/poe2/mod-tiers.json': 'mod-tiers.json',
      'data/poe2/bases.json': 'mod-tiers.json',
    });
    const { log, lines } = logger();
    expect(createTierTable(files.read, log)()).toBeNull();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^tier table: data\/poe2\/bases\.json: bases /);
  });
});

// @layer module. S23 R3, AC2: the PoE1 tier table indexes every stat key of the committed files, and a planted row of 3
// keys and 2 weights or an unreadable file answers null with one log line and no throw.
// lift-verified 2026-11-29 no-restricted-imports fires on node:fs without it
// eslint-disable-next-line no-restricted-imports -- the committed generated tables are data, not fixtures readFixture serves
import { readFileSync } from 'node:fs';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createPoe1TierTable } from './tier-table.ts';

const committed = (relPath: string): string =>
  readFileSync(new URL(`../../${relPath}`, import.meta.url), 'utf8');

/** The committed file's stat keys, read apart from the loader. */
const statKeysOf = (text: string): string[] => {
  const read = parseJson(
    text,
    z.looseObject({ stats: z.record(z.string(), z.unknown()) }),
    'mod-weights',
  );
  return read.ok ? Object.keys(read.value.stats) : [];
};

const BASES =
  '{"bases":{"Two-Stone Ring":{"tags":["ring","default"],"armour":false,"evasion":false,"energyShield":false}}}';
const SHORT_ROW = '{"stats":{"123":[[1,["ring","amulet","default"],[500,0]]]}}';

/** Ordinal order: stat keys are ascii digits. */
const ordinal = (a: string, b: string): number => Number(a > b) - Number(a < b);

const logger = () => {
  const lines: string[] = [];
  return { log: (line: string) => lines.push(line), lines };
};

describe('PoE1 tier table', () => {
  it('the committed files index every stat key, and a planted row of 3 keys and 2 weights or an unreadable file answer null and log once with no throw', () => {
    const files = new Map([
      ['data/poe1/mod-weights.json', committed('data/poe1/mod-weights.json')],
      ['data/poe1/bases.json', committed('data/poe1/bases.json')],
    ]);
    const statKeys = statKeysOf(files.get('data/poe1/mod-weights.json') ?? '{}');
    const good = logger();
    const table = createPoe1TierTable((p) => files.get(p) ?? null, good.log)();

    const short = logger();
    const shortRead = createPoe1TierTable(
      (p) => (p === 'data/poe1/bases.json' ? BASES : SHORT_ROW),
      short.log,
    );
    const unreadable = logger();
    const absent = createPoe1TierTable(() => null, unreadable.log);

    expect({
      indexed: table === null ? null : [...table.entries.keys()].toSorted(ordinal),
      bases: (table?.bases.size ?? 0) > 0,
      goodLog: good.lines,
      short: [shortRead(), shortRead()],
      shortLog: short.lines,
      absent: [absent(), absent()],
      absentLog: unreadable.lines,
    }).toEqual({
      indexed: statKeys.toSorted(ordinal),
      bases: true,
      goodLog: [],
      short: [null, null],
      shortLog: [
        'poe1 tier table: data/poe1/mod-weights.json: stat 123 has a row of 3 weight keys and 2 values; pricing ranks without tier depth',
      ],
      absent: [null, null],
      absentLog: [
        'poe1 tier table: data/poe1/mod-weights.json: unreadable; pricing ranks without tier depth',
      ],
    });
  });
});

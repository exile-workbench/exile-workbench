// @layer unit. S18 R8, AC8: closed days by max(the UTC day, the newest name in the folder), and stream folders by the day files they hold.
import { describe, expect, it } from 'vitest';
import { closedDays, streamFolders } from './closed.ts';

const DAYS = ['2026-10-28.jsonl', '2026-10-29.jsonl', '2026-10-31.jsonl'] as const;

describe('closedDays', () => {
  it('files 2026-10-28, 2026-10-29, 2026-10-31 close 28 and 29 at wall day 2026-10-30, close all three at 2026-11-02, and a nested stream folder is judged by its own names', () => {
    expect(closedDays(DAYS, Date.UTC(2026, 9, 30, 23, 59))).toEqual(['2026-10-28', '2026-10-29']);
    expect(closedDays(DAYS, Date.UTC(2026, 10, 2, 0, 0))).toEqual([
      '2026-10-28',
      '2026-10-29',
      '2026-10-31',
    ]);
    // A nested folder holding only 2026-10-28 is open on that day: its own newest name, not its neighbour's.
    expect(
      closedDays(['2026-10-28.jsonl', '2026-10-28.parquet'], Date.UTC(2026, 9, 28, 12)),
    ).toEqual([]);
    expect(closedDays(['2026-10-28.jsonl'], Date.UTC(2026, 9, 29, 0))).toEqual(['2026-10-28']);
  });
});

describe('streamFolders', () => {
  it('every folder under archive/poe2 holding a YYYY-MM-DD.jsonl is a stream, export-pg/agent_price_items included, and a .parquet or .tmp name is no day', () => {
    expect(
      streamFolders([
        'price/2026-10-28.jsonl',
        'price/2026-10-28.parquet',
        'export-pg/agent_price_items/2026-10-01.jsonl',
        'export-pg/notes.md',
        'trade\\2026-10-29.jsonl',
        'old/2026-10-27.parquet',
        'scratch/2026-10-27.parquet.tmp',
        '2026-10-27.jsonl',
      ]),
    ).toEqual(['export-pg/agent_price_items', 'price', 'trade']);
  });
});

// @layer unit. S11 R6: the line envelope's member order and its round trip.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import { exportLine } from './line.ts';

describe('line', () => {
  it('a line serializes v, table, exportedAt, row in that order with row members in catalog order and parses back to the same row', () => {
    const row = { id: 3, league: 'Standard', answer: '{"x":1}', tags: ['a'], ok: true, gone: null };
    const text = exportLine('agent_price_items', 1_793_318_400_000, row);
    expect(
      text.startsWith(
        '{"v":1,"table":"agent_price_items","exportedAt":1793318400000,"row":{"id":3,"league"',
      ),
    ).toBe(true);
    const parsed = parseJson(
      text,
      z.object({
        v: z.literal(1),
        table: z.string(),
        exportedAt: z.number(),
        row: z.record(z.string(), z.unknown()),
      }),
      'export line',
    );
    if (!parsed.ok) {
      throw new Error('the line does not parse');
    }
    expect(Object.keys(parsed.value)).toStrictEqual(['v', 'table', 'exportedAt', 'row']);
    expect(Object.keys(parsed.value.row)).toStrictEqual([
      'id',
      'league',
      'answer',
      'tags',
      'ok',
      'gone',
    ]);
    expect(parsed.value.row).toStrictEqual(row);
    expect(text).not.toContain('\n');
  });
});

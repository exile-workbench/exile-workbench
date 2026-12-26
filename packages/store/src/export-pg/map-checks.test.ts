// @layer unit. S11 R11, R12, AC13: old agent_price_items rows map to price_checks rows of answer_v 0, or are skipped by reason.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { itemHash } from '@exile-workbench/contracts';
import { mapCheck, provenanceRunId } from './map-checks.ts';
import type { OldRow } from './types.ts';

const ITEM = 'Item Class: Rings\nRarity: Rare\nBlood Loop\nRuby Ring';
const answered = (over: Readonly<Record<string, OldRow[string]>>): OldRow => ({
  id: 7,
  created_at: 1_793_318_400_000,
  league: 'Standard',
  purpose: 'panel',
  build: null,
  request: JSON.stringify({ itemText: ITEM, league: 'Standard' }),
  answer: '{"status":"ok","price":{"amount":3,"currency":"exalted"}}',
  status: 200,
  answer_status: 'ok',
  rung0_hash: 'r0-abc',
  searches: 2,
  fetches: 1,
  ladder: null,
  listing_ids: null,
  replay_of: null,
  ...over,
});

const rowOf = (row: OldRow): Readonly<Record<string, string | number | null>> => {
  const mapped = mapCheck(row);
  if (mapped.kind !== 'row') {
    throw new Error(`skipped: ${mapped.reason}`);
  }
  return mapped.row;
};

describe('map checks', () => {
  it('ok, insufficient_data, no_market and no-market answered runs map to kind run with status ok, insufficient_data, no-market, no-market, answer_v 0, rules_v and own_key null, item_hash itemHash(itemText), run_id the 32-hex provenance, and no-mods, a 400, a 499, a replay and a null answer are skipped by reason', () => {
    const statuses = ['ok', 'insufficient_data', 'no_market', 'no-market'].map((answerStatus, i) =>
      rowOf(answered({ id: i + 1, answer_status: answerStatus })),
    );
    expect(statuses.map((row) => row['status'])).toEqual([
      'ok',
      'insufficient_data',
      'no-market',
      'no-market',
    ]);
    const first = statuses[0];
    const expectedRunId = createHash('sha256')
      .update('export-pg:agent_price_items:1')
      .digest('hex')
      .slice(0, 32);
    expect(provenanceRunId('agent_price_items', 1)).toBe(expectedRunId);
    expect(first).toEqual({
      ts: 1_793_318_400_000,
      kind: 'run',
      run_id: expectedRunId,
      replay_of: null,
      league: 'Standard',
      origin: 'panel',
      item_hash: itemHash(ITEM),
      item_text: ITEM,
      rung0_hash: 'r0-abc',
      category: null,
      status: 'ok',
      answer: '{"status":"ok","price":{"amount":3,"currency":"exalted"}}',
      answer_v: 0,
      refusal: null,
      searches: 2,
      fetches: 1,
      rules_v: null,
      own_key: null,
    });
    expect(first?.['run_id']).toMatch(/^[0-9a-f]{32}$/u);
    expect(rowOf(answered({ purpose: null }))['origin']).toBe('unknown');
    expect(rowOf(answered({ purpose: '' }))['origin']).toBe('unknown');
    const blank = rowOf(answered({ request: '' }));
    expect([blank['item_text'], blank['item_hash']]).toEqual(['', itemHash('')]);

    const skipped = [
      answered({ answer_status: 'no-mods' }),
      answered({ status: 400, answer_status: null, answer: '{"error":"refused"}' }),
      answered({ status: 499, answer_status: null, answer: null }),
      answered({ replay_of: 3 }),
      answered({ answer: null }),
    ].map((row) => mapCheck(row));
    expect(skipped).toEqual([
      { kind: 'skip', reason: 'status:no-mods' },
      { kind: 'skip', reason: 'not-200' },
      { kind: 'skip', reason: 'not-200' },
      { kind: 'skip', reason: 'replay' },
      { kind: 'skip', reason: 'no-answer' },
    ]);
  });

  it('an answer with rungs [{totalBefore 5, totalAfter 0}] maps with rungs [] and rungsStripped, and an answer with no rungs member keeps its text byte for byte', () => {
    const old = '{"status":"ok","rungs":[{"totalBefore":5,"totalAfter":0}],"n":1}';
    const stripped = mapCheck(answered({ answer: old }));
    expect(stripped).toMatchObject({ kind: 'row', rungsStripped: true });
    expect(stripped.kind === 'row' ? stripped.row['answer'] : null).toBe(
      '{"status":"ok","rungs":[],"n":1}',
    );
    const kept = '{ "status" : "ok",  "rungs": [] }';
    const plain = mapCheck(answered({ answer: kept }));
    expect(plain).toMatchObject({ kind: 'row', rungsStripped: false });
    expect(plain.kind === 'row' ? plain.row['answer'] : null).toBe(kept);
    const noRungs = '{"status":"ok" ,"price":null}';
    expect(rowOf(answered({ answer: noRungs }))['answer']).toBe(noRungs);
  });
});

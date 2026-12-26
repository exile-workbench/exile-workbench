// @layer unit. S3 R14 / AC14: a fetch answer is matched to the asked ids by entry id, nulls go to missing, strays to warnings.
import { readFixture } from '@exile-workbench/config/testing';
import {
  ListingIdSchema,
  parseJson,
  Trade2FetchAnswerSchema,
  type ListingId,
  type Trade2FetchAnswer,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { assembleChunk } from './assemble.ts';

type Ref = { readonly file: string; readonly offset: number; readonly length: number };

const REF: Ref = { file: 'trade-2026-10-27.jsonl', offset: 4096, length: 27_000 } as const;
const EXTRA_ID: ListingId = ListingIdSchema.parse('f'.repeat(64));
const NULLED_AT = 3;

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T => {
  if (!r.ok) {
    throw new Error(`fixture did not parse: ${String(r.error)}`);
  }
  return r.value;
};

/** r5.json's recorded answer, parsed with S1's fetch schema. */
const r5Answer = (): Trade2FetchAnswer => {
  const tape = unwrap(
    parseJson(
      readFixture('packages/contracts/fixtures/trade2/r5.json'),
      z.looseObject({ body: z.string() }),
      'r5 tape',
    ),
  );
  return unwrap(parseJson(tape.body, Trade2FetchAnswerSchema, 'Trade2FetchAnswer'));
};

const listingAt = (answer: Trade2FetchAnswer, index: number): Trade2Listing => {
  const entry = answer.result[index];
  if (entry === null || entry === undefined) {
    throw new Error(`r5 entry ${String(index)} is not a listing`);
  }
  return entry;
};

describe('assemble', () => {
  it('r5.json asked in reverse order with one entry nulled and one extra entry gives listings in the asked order, the nulled id in missing, the extra id named in warnings and archived positions per listing', () => {
    const recorded = r5Answer();
    expect(recorded.result).toHaveLength(10);
    const recordedIds = recorded.result.map((_, i) => listingAt(recorded, i).id);
    const nulledId = recordedIds[NULLED_AT];
    const askedIds = [...recordedIds].reverse();

    const extra: Trade2Listing = { ...listingAt(recorded, 0), id: EXTRA_ID };
    const result = [...recorded.result.map((e, i) => (i === NULLED_AT ? null : e)), extra];
    const answer: Trade2FetchAnswer = { ...recorded, result };

    const chunk = assembleChunk(askedIds, answer, REF);

    const expectedIds = askedIds.filter((id) => id !== nulledId);
    expect(chunk.listings.map((l) => l.id)).toEqual(expectedIds);
    expect(chunk.missing).toEqual([nulledId]);
    expect(chunk.warnings).toHaveLength(1);
    expect(chunk.warnings[0]).toContain(EXTRA_ID);
    expect(chunk.archived).toEqual(
      expectedIds.map((id) => ({ ref: REF, index: recordedIds.indexOf(id) })),
    );
    // The listing is the parsed entry itself, never a copy or a re-serialized form.
    expect(chunk.listings[0]).toBe(listingAt(recorded, 9));
    expect(chunk).not.toHaveProperty('raw');
  });

  it('a second entry for one id is dropped and named, an absent asked id is missing, and the first entry is kept', () => {
    const recorded = r5Answer();
    const first = listingAt(recorded, 0);
    const second = listingAt(recorded, 1);
    const absent: ListingId = ListingIdSchema.parse('a'.repeat(64));
    const answer: Trade2FetchAnswer = { result: [first, { ...first }, second] };

    const chunk = assembleChunk([second.id, absent, first.id], answer, REF);

    expect(chunk.listings).toEqual([second, first]);
    expect(chunk.listings[1]).toBe(first);
    expect(chunk.missing).toEqual([absent]);
    expect(chunk.warnings).toHaveLength(1);
    expect(chunk.warnings[0]).toContain(first.id);
    expect(chunk.warnings[0]).toContain('duplicate');
    expect(chunk.archived).toEqual([
      { ref: REF, index: 2 },
      { ref: REF, index: 0 },
    ]);
  });
});

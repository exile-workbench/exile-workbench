// @layer unit. S32 R7, AC6(b): the pair message is strict and carries a 64-hex token; the answer names one refusal reason and never a token.
import { describe, expect, it } from 'vitest';
import { PairAnswerSchema, PairMessageSchema } from './pair.ts';

const TOKEN = 'a'.repeat(64);

describe('PairMessage', () => {
  it('kind pair with a 64-hex token parses, an extra member, a short token or another kind refuses', () => {
    expect(PairMessageSchema.safeParse({ kind: 'pair', token: TOKEN }).success).toBe(true);
    expect(PairMessageSchema.safeParse({ kind: 'pair', token: TOKEN, y: 1 }).success).toBe(false);
    expect(PairMessageSchema.safeParse({ kind: 'pair', token: 'x' }).success).toBe(false);
    expect(PairMessageSchema.safeParse({ kind: 'pair', token: 'A'.repeat(64) }).success).toBe(
      false,
    );
    expect(PairMessageSchema.safeParse({ kind: 'hello', token: TOKEN }).success).toBe(false);
  });
});

describe('PairAnswer', () => {
  it('ok true alone or ok false with one of the six reasons parses, a token member or another reason refuses', () => {
    expect(PairAnswerSchema.safeParse({ ok: true }).success).toBe(true);
    for (const reason of [
      'bad-message',
      'foreign-origin',
      'no-daemon',
      'token-refused',
      'timeout',
      'storage-failed',
    ]) {
      expect(PairAnswerSchema.safeParse({ ok: false, reason }).success).toBe(true);
    }
    expect(PairAnswerSchema.safeParse({ ok: true, token: TOKEN }).success).toBe(false);
    expect(PairAnswerSchema.safeParse({ ok: false, reason: 'other' }).success).toBe(false);
    expect(PairAnswerSchema.safeParse({ ok: false }).success).toBe(false);
  });
});

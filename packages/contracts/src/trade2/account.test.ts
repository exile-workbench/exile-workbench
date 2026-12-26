// @layer unit. S16 R24: the account answer holds name#NNNN or null, strict.
import { describe, expect, it } from 'vitest';
import { TradeAccountAnswerSchema } from './account.ts';

describe('TradeAccountAnswerSchema', () => {
  it('accepts ok true with a name#NNNN account or null and refuses an unknown key and a name without the #NNNN tail', () => {
    expect(TradeAccountAnswerSchema.safeParse({ ok: true, account: 'Exile#1234' }).success).toBe(
      true,
    );
    expect(TradeAccountAnswerSchema.safeParse({ ok: true, account: null }).success).toBe(true);
    expect(TradeAccountAnswerSchema.safeParse({ ok: true, account: null, x: 1 }).success).toBe(
      false,
    );
    expect(TradeAccountAnswerSchema.safeParse({ ok: true, account: 'Exile' }).success).toBe(false);
    expect(TradeAccountAnswerSchema.safeParse({ ok: true, account: 'Exile#12' }).success).toBe(
      false,
    );
    expect(TradeAccountAnswerSchema.safeParse({ ok: true, account: 'Some One#1234' }).success).toBe(
      false,
    );
    expect(TradeAccountAnswerSchema.safeParse({ ok: false, account: null }).success).toBe(false);
  });
});

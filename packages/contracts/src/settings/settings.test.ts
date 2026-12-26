// @layer unit. S16 R3, R4: the settings answers are strict, a put answer is ok true only.
import { describe, expect, it } from 'vitest';
import { SettingsAnswerSchema, SettingsPutAnswerSchema } from './settings.ts';

describe('SettingsAnswerSchema', () => {
  it('accepts sections with a schema object or null, any value and a boolean restartNeeded, and refuses an unknown key', () => {
    const answer = {
      ok: true,
      sections: [
        {
          name: 'daemon',
          schema: { type: 'object', properties: {} },
          value: { port: 17860 },
          restartNeeded: true,
        },
        { name: 'price', schema: null, value: 'x', restartNeeded: false },
        { name: 'trade', schema: null, value: null, restartNeeded: true },
      ],
    };
    expect(SettingsAnswerSchema.safeParse(answer).success).toBe(true);
    expect(SettingsAnswerSchema.safeParse({ ...answer, extra: 1 }).success).toBe(false);
    const sectionExtra = {
      ok: true,
      sections: [{ name: 'a', schema: null, value: 1, restartNeeded: true, x: 1 }],
    };
    expect(SettingsAnswerSchema.safeParse(sectionExtra).success).toBe(false);
    const badRestart = {
      ok: true,
      sections: [{ name: 'a', schema: null, value: 1, restartNeeded: 'yes' }],
    };
    expect(SettingsAnswerSchema.safeParse(badRestart).success).toBe(false);
    const arraySchema = {
      ok: true,
      sections: [{ name: 'a', schema: [], value: 1, restartNeeded: true }],
    };
    expect(SettingsAnswerSchema.safeParse(arraySchema).success).toBe(false);
  });
});

describe('SettingsPutAnswerSchema', () => {
  it('accepts ok true with restartNeeded and refuses ok false', () => {
    expect(SettingsPutAnswerSchema.safeParse({ ok: true, restartNeeded: false }).success).toBe(
      true,
    );
    expect(SettingsPutAnswerSchema.safeParse({ ok: false, restartNeeded: false }).success).toBe(
      false,
    );
    expect(SettingsPutAnswerSchema.safeParse({ ok: true }).success).toBe(false);
    expect(SettingsPutAnswerSchema.safeParse({ ok: true, restartNeeded: true, x: 1 }).success).toBe(
      false,
    );
  });
});

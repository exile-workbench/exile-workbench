// @layer unit. S5 R22, R23, TS-MOD-19: a section parses as its schema says, unknown keys at every depth named and left out, any other issue refuses.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseLoose } from './loose.ts';

const schema = z.strictObject({
  a: z.strictObject({ b: z.string(), c: z.strictObject({ d: z.number() }).exactOptional() }),
  list: z.array(z.strictObject({ n: z.number() })),
  ui: z.strictObject({ theme: z.string().default('dark') }).default({ theme: 'dark' }),
});

describe('parseLoose', () => {
  it('names every unknown key at every depth from one parse, strips them from a copy and answers the parsed value', () => {
    const raw = {
      x: 1,
      a: { b: 's', y: 2, c: { d: 1, w: 4 } },
      list: [{ n: 1, z: 3 }, { n: 2 }],
      ui: { newer: true },
    };
    const copy = structuredClone(raw);

    const parsed = parseLoose('mod', schema, raw);

    expect(parsed.ok ? parsed.value.value : parsed.error).toEqual({
      a: { b: 's', c: { d: 1 } },
      list: [{ n: 1 }, { n: 2 }],
      ui: { theme: 'dark' },
    });
    expect(parsed.ok ? parsed.value.input : parsed.error).toEqual({
      a: { b: 's', c: { d: 1 } },
      list: [{ n: 1 }, { n: 2 }],
      ui: {},
    });
    const unknown = parsed.ok ? parsed.value.unknown : [];
    expect(unknown).toHaveLength(5);
    expect(new Set(unknown)).toEqual(
      new Set(['mod.a.c.w', 'mod.a.y', 'mod.list.0.z', 'mod.ui.newer', 'mod.x']),
    );
    expect(raw).toEqual(copy);
  });

  it('a section with no unknown key answers the file text as its input, the parsed value beside it', () => {
    const raw = { a: { b: 's' }, list: [] };

    const parsed = parseLoose('mod', schema, raw);

    expect(parsed).toEqual({
      ok: true,
      value: { value: { ...raw, ui: { theme: 'dark' } }, input: raw, unknown: [] },
    });
  });

  it('a known field of the wrong type refuses with its zod path, beside an unknown key too', () => {
    const parsed = parseLoose('mod', schema, { x: 1, a: { b: 5 }, list: [] });

    expect(parsed).toMatchObject({ ok: false, error: { zodPath: 'mod.a.b' } });
  });
});

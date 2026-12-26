// @layer unit. S32 R9, R14: the content-script message union, strict, with S32's one member, and the worker's strict hello answer.
import { describe, expect, it } from 'vitest';
import { ExtMessageSchema, HelloAnswerSchema, SearchAnswerSchema } from './messages.ts';

describe('ExtMessage', () => {
  it('hello with page trade, trade2 or pobbin (S33) parses, another page or an extra member refuses', () => {
    expect(ExtMessageSchema.safeParse({ kind: 'hello', page: 'trade' }).success).toBe(true);
    expect(ExtMessageSchema.safeParse({ kind: 'hello', page: 'trade2' }).success).toBe(true);
    expect(ExtMessageSchema.safeParse({ kind: 'hello', page: 'pobbin' }).success).toBe(true);
    expect(ExtMessageSchema.safeParse({ kind: 'hello', page: 'trade', x: 1 }).success).toBe(false);
    expect(ExtMessageSchema.safeParse({ kind: 'pair', page: 'trade' }).success).toBe(false);
  });

  it('the hello answer is exactly { autoExpandFilters: boolean }', () => {
    expect(HelloAnswerSchema.safeParse({ autoExpandFilters: true }).success).toBe(true);
    expect(HelloAnswerSchema.safeParse({ autoExpandFilters: true, paired: true }).success).toBe(
      true,
    );
    expect(HelloAnswerSchema.safeParse({ autoExpandFilters: 'true' }).success).toBe(false);
    expect(HelloAnswerSchema.safeParse({ autoExpandFilters: true, token: 'x' }).success).toBe(
      false,
    );
    expect(HelloAnswerSchema.safeParse({}).success).toBe(false);
  });

  it('the hello answer may carry clickBind (S33): 1 to 32 characters, no control character', () => {
    const answer = (clickBind: unknown): boolean =>
      HelloAnswerSchema.safeParse({ autoExpandFilters: true, clickBind }).success;
    expect(answer('mouse1')).toBe(true);
    expect(answer('ctrl+alt+shift+meta+mouse4')).toBe(true);
    for (const bad of ['', 'x'.repeat(33), 'mouse1\n', 1, null]) {
      expect(answer(bad)).toBe(false);
    }
  });
});

describe('SearchAnswer', () => {
  const accepts = (v: unknown): boolean => SearchAnswerSchema.safeParse(v).success;

  it('opened with an item name, its unmatched lines and counted parses, failed with a toast parses', () => {
    expect(
      accepts({ kind: 'opened', itemName: 'Doom Veil', unmatched: ['^x7F7F7Fa'], counted: true }),
    ).toBe(true);
    expect(accepts({ kind: 'opened', itemName: 'X', unmatched: [], counted: false })).toBe(true);
    expect(
      accepts({ kind: 'opened', itemName: 'X', unmatched: [], counted: null, leagueNote: 'a' }),
    ).toBe(true);
    expect(accepts({ kind: 'failed', toast: 'the bank did not answer' })).toBe(true);
  });

  it('an extra member, an empty or over-long text, a control character and 65 unmatched lines refuse', () => {
    const opened = { kind: 'opened', itemName: 'X', unmatched: [], counted: true };
    expect(accepts({ ...opened, x: 1 })).toBe(false);
    expect(accepts({ ...opened, itemName: '' })).toBe(false);
    expect(accepts({ ...opened, itemName: 'x'.repeat(257) })).toBe(false);
    expect(accepts({ ...opened, unmatched: ['a\u0000'] })).toBe(false);
    expect(accepts({ ...opened, unmatched: Array.from({ length: 65 }, () => 'a') })).toBe(false);
    expect(accepts({ kind: 'failed', toast: '' })).toBe(false);
    expect(accepts({ kind: 'failed', toast: 'x'.repeat(513) })).toBe(false);
    expect(accepts({ kind: 'failed' })).toBe(false);
  });
});

const slotTarget = { slot: 'Body Armour' } as const;
const socketTarget = { socketIndex: 1, socketCount: 3 } as const;
const gemTarget = { gemIndex: 0, gemCount: 5 } as const;
const search = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  kind: 'search',
  game: 'poe1',
  buildId: 'aB3_-x',
  target: slotTarget,
  selects: [{ name: 'gear-set', value: 'Default', options: ['Leveling', 'Default'] }],
  ...over,
});
const accepts = (v: unknown): boolean => ExtMessageSchema.safeParse(v).success;

describe('ExtMessage S33', () => {
  it('search with game poe1, a build id, a slot target, a socket target and a gem target parses', () => {
    expect(accepts(search())).toBe(true);
    expect(accepts(search({ game: 'poe2', target: socketTarget, selects: [] }))).toBe(true);
    expect(accepts(search({ target: gemTarget }))).toBe(true);
  });

  it('search with an extra member or game poe3 refuses', () => {
    expect(accepts(search({ x: 1 }))).toBe(false);
    expect(accepts(search({ game: 'poe3' }))).toBe(false);
    expect(accepts(search({ target: { ...slotTarget, x: 1 } }))).toBe(false);
    expect(accepts(search({ target: { slot: 'Helmet', socketIndex: 0, socketCount: 1 } }))).toBe(
      false,
    );
    expect(accepts(search({ selects: [{ name: 'a', value: 'b', options: ['b'], x: 1 }] }))).toBe(
      false,
    );
    expect(accepts(search({ target: {} }))).toBe(false);
  });

  it('ninja-prices with a tab slug and a league slug parses', () => {
    expect(accepts({ kind: 'ninja-prices', tab: 'unique-accessories', leagueSlug: 'mirage' })).toBe(
      true,
    );
    expect(accepts({ kind: 'ninja-prices', tab: 'currency', leagueSlug: 'hardcore-mirage' })).toBe(
      true,
    );
    expect(accepts({ kind: 'ninja-prices', tab: 'currency' })).toBe(false);
    expect(accepts({ kind: 'ninja-prices', tab: 'currency', leagueSlug: 'a', x: 1 })).toBe(false);
  });

  it('ninja-corpus refuses: the worker builds the regex on ninja-filter, no page reads the corpus', () => {
    expect(accepts({ kind: 'ninja-corpus' })).toBe(false);
  });

  it('hello keeps parsing as in S32', () => {
    expect(accepts({ kind: 'hello', page: 'trade' })).toBe(true);
    expect(accepts({ kind: 'hello', page: 'trade2' })).toBe(true);
    expect(accepts({ kind: 'hello', page: 'pobbin' })).toBe(true);
    expect(accepts({ kind: 'hello', page: 'ninja' })).toBe(false);
    expect(accepts({ kind: 'hello', page: 'trade', game: 'poe1' })).toBe(false);
  });

  it('a build id of 1 to 96 characters of [A-Za-z0-9_-] passes, empty, 97 characters and any other character refuse', () => {
    expect(accepts(search({ buildId: 'a' }))).toBe(true);
    expect(accepts(search({ buildId: 'a'.repeat(96) }))).toBe(true);
    for (const bad of ['', 'a'.repeat(97), 'a/b', 'a b', '../x', 'a\n', 'é', 'a.b']) {
      expect(accepts(search({ buildId: bad }))).toBe(false);
    }
  });

  it('a user paste names its user, 1 to 64 characters of [A-Za-z0-9_-]; empty, 65 characters, a slash or another character refuse', () => {
    expect(accepts(search({ user: 'some_User-1' }))).toBe(true);
    expect(accepts(search({ user: 'u'.repeat(64) }))).toBe(true);
    for (const bad of ['', 'u'.repeat(65), 'a/b', 'a b', '..', 'é', 1]) {
      expect(accepts(search({ user: bad }))).toBe(false);
    }
  });

  it('a string holds no control character and stays inside its length bound', () => {
    expect(accepts(search({ target: { slot: 'x'.repeat(32) } }))).toBe(true);
    for (const slot of ['', 'x'.repeat(33), 'a\u0000b', 'a\nb', 'a\u007fb', 'a\u0085b']) {
      expect(accepts(search({ target: { slot } }))).toBe(false);
    }
    const sel = (name: string, value: string): Record<string, unknown> =>
      search({ selects: [{ name, value, options: [value] }] });
    expect(accepts(sel('n'.repeat(64), 'v'.repeat(128)))).toBe(true);
    expect(accepts(sel('n', ''))).toBe(true);
    for (const [name, value] of [
      ['', 'v'],
      ['n'.repeat(65), 'v'],
      ['n', 'v'.repeat(129)],
      ['n\tm', 'v'],
      ['n', 'v\u0000'],
    ] as const) {
      expect(accepts(sel(name, value))).toBe(false);
    }
  });

  it('a select carries its option texts, at most 64, and its value is one of them', () => {
    const select = (value: string, options: readonly unknown[]): boolean =>
      accepts(search({ selects: [{ name: 'item-set', value, options }] }));
    expect(select('Default', ['Leveling', 'Default'])).toBe(true);
    expect(select('', [''])).toBe(true);
    expect(
      select(
        'b',
        Array.from({ length: 64 }, (_, i) => (i === 63 ? 'b' : 'a')),
      ),
    ).toBe(true);
    expect(select('Default', ['Leveling'])).toBe(false);
    expect(select('Default', [])).toBe(false);
    expect(
      select(
        'a',
        Array.from({ length: 65 }, () => 'a'),
      ),
    ).toBe(false);
    expect(select('a', ['a', 'x'.repeat(129)])).toBe(false);
    expect(select('a', ['a', 'b\u0000'])).toBe(false);
    expect(select('a', ['a', 1])).toBe(false);
    expect(accepts(search({ selects: [{ name: 'n', value: 'a' }] }))).toBe(false);
  });

  it('selects holds at most 16 entries', () => {
    const entry = { name: 'n', value: 'v', options: ['v'] };
    expect(accepts(search({ selects: Array.from({ length: 16 }, () => entry) }))).toBe(true);
    expect(accepts(search({ selects: Array.from({ length: 17 }, () => entry) }))).toBe(false);
  });

  it('the integers are non-negative, bounded, and an index is below its count', () => {
    expect(accepts(search({ target: { socketIndex: 0, socketCount: 1 } }))).toBe(true);
    expect(accepts(search({ target: { socketIndex: 63, socketCount: 64 } }))).toBe(true);
    expect(accepts(search({ target: { gemIndex: 127, gemCount: 128 } }))).toBe(true);
    for (const target of [
      { socketIndex: 1, socketCount: 1 },
      { socketIndex: 2, socketCount: 1 },
      { socketIndex: -1, socketCount: 3 },
      { socketIndex: 0, socketCount: 65 },
      { socketIndex: 0.5, socketCount: 3 },
      { gemIndex: 5, gemCount: 5 },
      { gemIndex: -1, gemCount: 5 },
      { gemIndex: 0, gemCount: 129 },
      { gemIndex: 0, gemCount: 0 },
      { gemIndex: 0, gemCount: Number.NaN },
      { gemIndex: 0, gemCount: Number.POSITIVE_INFINITY },
    ]) {
      expect(accepts(search({ target }))).toBe(false);
    }
  });

  it('a ninja tab is a lower-case slug of 1 to 32 characters and a league slug 1 to 64 of [A-Za-z0-9_-]', () => {
    const prices = (tab: string, leagueSlug: string): Record<string, unknown> => ({
      kind: 'ninja-prices',
      tab,
      leagueSlug,
    });
    expect(accepts(prices('t'.repeat(32), 'L'.repeat(64)))).toBe(true);
    for (const [tab, leagueSlug] of [
      ['', 'mirage'],
      ['t'.repeat(33), 'mirage'],
      ['Currency', 'mirage'],
      ['cur rency', 'mirage'],
      ['currency\n', 'mirage'],
      ['currency', ''],
      ['currency', 'l'.repeat(65)],
      ['currency', 'mirage/x'],
      ['currency', 'mirage\u0000'],
      ['currency', 'mi rage'],
    ] as const) {
      expect(accepts(prices(tab, leagueSlug))).toBe(false);
    }
  });
});

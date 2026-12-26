// @layer unit. The family table (R1) and each family's starting windows: AC10 the cold and measured seeds replaced by the first answer (R7), AC11 the static ninja window (R8).
import { FamilySchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { acquireNow, advance, makeBank, request } from '../testing/fake-bank.ts';
import { DESYNC_PAD_MS } from './constants.ts';
import { createFamilyTable, FAMILIES, seedWindowsFor } from './families.ts';
import { createFamilyLimiter, type FamilyLimiter } from './family-limiter.ts';
import { parseRateHeaders, type ParsedRate } from './headers.ts';

const specs = (limiter: FamilyLimiter): readonly (readonly [string, number, number, number])[] =>
  limiter.windows.map((w) => [w.rule, w.max, w.periodMs, w.timeoutMs] as const);

const parsed = (headers: Readonly<Record<string, string>>, status: number): ParsedRate => {
  const rate = parseRateHeaders(headers, status);
  if (rate === null) {
    throw new Error('expected an observation');
  }
  return rate;
};

describe('families', () => {
  it('the table holds exactly the 11 wire names in R1 order', () => {
    expect(FAMILIES).toEqual([
      'search',
      'fetch',
      'exchange',
      'history',
      'trade-data',
      'ninja',
      'cdn',
      'stash-items',
      'character',
      'ninja-builds',
      'character-poe2',
    ]);
    expect(FAMILIES.map((f) => FamilySchema.safeParse(f).success)).toEqual(
      FAMILIES.map(() => true),
    );
  });

  it('a fresh bank holds one 1:5000 search window and the four measured rows of stash-items and character, and the first stash answer replaces them', () => {
    const now = 1000;
    const search = createFamilyLimiter({ family: 'search' });
    const stash = createFamilyLimiter({ family: 'stash-items' });
    const character = createFamilyLimiter({ family: 'character' });

    expect(specs(search)).toEqual([['', 1, 5000, 5000]]);
    expect(specs(stash)).toEqual([
      ['Account', 30, 60000, 60000],
      ['Account', 100, 1800000, 600000],
      ['Ip', 45, 60000, 120000],
      ['Ip', 180, 1800000, 600000],
    ]);
    expect(specs(character)).toEqual([
      ['Account', 10, 60000, 60000],
      ['Account', 50, 1800000, 600000],
      ['Ip', 30, 60000, 120000],
      ['Ip', 120, 1800000, 600000],
    ]);

    const result = stash.learn(
      parsed(
        {
          'X-Rate-Limit-Rules': 'Account,Ip',
          'X-Rate-Limit-Account': '15:10:60,45:300:300',
          'X-Rate-Limit-Account-State': '1:10:0,1:300:0',
          'X-Rate-Limit-Ip': '20:10:120',
          'X-Rate-Limit-Ip-State': '1:10:0',
        },
        200,
      ),
      now,
    );

    expect(result.destroyed).toBe(4);
    expect(result.created).toBe(3);
    expect(specs(stash)).toEqual([
      ['Account', 15, 10000, 60000],
      ['Account', 45, 300000, 300000],
      ['Ip', 20, 10000, 120000],
    ]);
    expect(specs(character)).toHaveLength(4);
  });

  it('ninja keeps its 4:60 self window through a headerless answer and a header set replaces it', () => {
    const now = 5000;
    const ninja = createFamilyLimiter({ family: 'ninja' });
    expect(specs(ninja)).toEqual([['self', 4, 60000, 60000]]);

    expect(parseRateHeaders({ 'Content-Type': 'application/json' }, 200)).toBeNull();
    const bare = ninja.learn(parsed({}, 429), now);
    expect(bare).toMatchObject({ destroyed: 0, created: 0, burned: 0 });
    expect(specs(ninja)).toEqual([['self', 4, 60000, 60000]]);
    expect(ninja.windows[0]?.padMs).toBe(0);

    ninja.learn(
      parsed(
        {
          'x-rate-limit-rules': 'Ip',
          'x-rate-limit-ip': '10:60:60',
          'x-rate-limit-ip-state': '0:60:0',
        },
        200,
      ),
      now,
    );
    expect(specs(ninja)).toEqual([['Ip', 10, 60000, 60000]]);
  });

  it('ninja-builds and cdn start on their self rows and every other learned family on the cold seed', () => {
    expect(seedWindowsFor('ninja-builds')).toEqual([
      { rule: 'self', max: 20, periodMs: 60000, timeoutMs: 60000 },
    ]);
    expect(seedWindowsFor('cdn')).toEqual([
      { rule: 'self', max: 4, periodMs: 1000, timeoutMs: 1000 },
      { rule: 'self', max: 120, periodMs: 60000, timeoutMs: 60000 },
    ]);
    const cold = [
      'search',
      'fetch',
      'exchange',
      'history',
      'trade-data',
      'character-poe2',
    ] as const;
    for (const family of cold) {
      expect(seedWindowsFor(family)).toEqual([
        { rule: '', max: 1, periodMs: 5000, timeoutMs: 5000 },
      ]);
    }
  });
});

describe('bank families', () => {
  it('a plugin family paces by its window and a repeated name is refused', async () => {
    const families = createFamilyTable();
    const window = { rule: '', max: 1, periodMs: 1000, timeoutMs: 5000 };
    expect(families.declare('plugin.acme.feed', window)).toBeNull();
    expect(families.declare('plugin.acme.feed', window)).toBe('name repeated');
    expect(families.declare('acme.feed', window)).toBe('name not plugin.<plugin>.<name>');
    expect(families.declare('plugin.acme.other', { ...window, max: 0 })).toBe('window refused');
    const h = await makeBank({ families });

    const first = await acquireNow(h, request('plugin.acme.feed'));
    const second = await acquireNow(h, request('plugin.acme.feed'));
    const waiting = second.grant;
    // The window's period plus the bank's desync pad (R4).
    await advance(h, 1000 + DESYNC_PAD_MS);

    expect(first.grant).toEqual({ kind: 'granted' });
    expect(waiting).toBeNull();
    expect(second.grant).toEqual({ kind: 'granted' });
    expect(families.families().slice(FAMILIES.length)).toEqual(['plugin.acme.feed']);
    expect(Object.keys(h.bank.status().families)).toContain('plugin.acme.feed');
    await expect(
      h.bank.acquire(request('plugin.acme.none'), new AbortController().signal),
    ).rejects.toThrow('unknown family');
    await h.bank.stop();
  });
});

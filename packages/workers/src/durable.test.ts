// @layer unit. Durable stand-down and the state key rule (S10 R15, R16): AC15 the value and its restore, AC16 the key rule.
import { describe, expect, it } from 'vitest';
import {
  checkStateKey,
  formatStandDown,
  JobStateKeyRefused,
  restoreStandDown,
  STAND_DOWN_KEY,
  type StandDownWarn,
} from './durable.ts';

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const STAND_DOWN_MS = 3_600_000;

type WarnSpy = { readonly warn: StandDownWarn; readonly calls: { raw: string }[] };

const warnSpy = (): WarnSpy => {
  const calls: { raw: string }[] = [];
  return { warn: (fields) => calls.push(fields), calls };
};

const restore = (raw: string | null, spy: WarnSpy) =>
  restoreStandDown({ raw, nowWallMs: NOW, standDownMs: STAND_DOWN_MS, warn: spy.warn });

const refusalOf = (key: string): unknown => {
  try {
    checkStateKey(key);
  } catch (e) {
    return e;
  }
  return undefined;
};

describe('durable', () => {
  it('a value 50 min ahead restores 50 min of stand-down with its failure count, one 5 h ahead restores standDownMs, one in the past restores none and {oops reads none with one warn', () => {
    const spy = warnSpy();
    expect(restore(formatStandDown({ untilWallMs: NOW + 50 * MIN, failures: 3 }), spy)).toEqual({
      remainingMs: 50 * MIN,
      failures: 3,
    });
    expect(restore(formatStandDown({ untilWallMs: NOW + 300 * MIN, failures: 4 }), spy)).toEqual({
      remainingMs: STAND_DOWN_MS,
      failures: 4,
    });
    expect(restore(formatStandDown({ untilWallMs: NOW - 1, failures: 3 }), spy)).toBeNull();
    expect(restore(formatStandDown({ untilWallMs: NOW, failures: 3 }), spy)).toBeNull();
    expect(restore(null, spy)).toBeNull();
    expect(restore('null', spy)).toBeNull();
    expect(spy.calls).toEqual([]);
    expect(restore('{oops', spy)).toBeNull();
    expect(spy.calls).toEqual([{ raw: '{oops' }]);
  });

  it('formats the fixed key order and round-trips', () => {
    expect(formatStandDown({ untilWallMs: 5, failures: 3 })).toBe('{"untilWallMs":5,"failures":3}');
    const spy = warnSpy();
    expect(restore(formatStandDown({ untilWallMs: NOW + MIN, failures: 0 }), spy)).toEqual({
      remainingMs: MIN,
      failures: 0,
    });
    expect(spy.calls).toEqual([]);
  });

  it.each([
    ['an array', '[1,2]'],
    ['a number', '7'],
    ['a string', '"stand-down"'],
    ['a missing key', `{"untilWallMs":${String(NOW + MIN)}}`],
    ['an extra key', `{"untilWallMs":${String(NOW + MIN)},"failures":3,"x":1}`],
    ['a fractional until', `{"untilWallMs":${String(NOW + MIN)}.5,"failures":3}`],
    ['a string failures', `{"untilWallMs":${String(NOW + MIN)},"failures":"3"}`],
    ['a negative failures', `{"untilWallMs":${String(NOW + MIN)},"failures":-1}`],
    ['an unsafe until', '{"untilWallMs":9007199254740993,"failures":3}'],
  ])('%s reads none with one warn', (_name, raw) => {
    const spy = warnSpy();
    expect(restore(raw, spy)).toBeNull();
    expect(spy.calls).toEqual([{ raw }]);
  });

  it('cuts the warned raw text to 200 characters', () => {
    const spy = warnSpy();
    const raw = `{${'x'.repeat(500)}`;
    expect(restore(raw, spy)).toBeNull();
    expect(spy.calls).toEqual([{ raw: raw.slice(0, 200) }]);
  });

  it('keys queue-cursor, head-position, Stand-down, a b, the empty key and a 65-character key throw JobStateKeyRefused and stand-down passes', () => {
    const refused = [
      'queue-cursor',
      'head-position',
      'Stand-down',
      'a b',
      '',
      `a${'b'.repeat(64)}`,
      '1abc',
      'abc\n',
    ];
    for (const key of refused) {
      const error = refusalOf(key);
      expect(error).toBeInstanceOf(JobStateKeyRefused);
      expect(error).toHaveProperty('name', 'JobStateKeyRefused');
      expect(error).toHaveProperty('message', `job state key refused: "${key}"`);
    }
    expect(STAND_DOWN_KEY).toBe('stand-down');
    expect(refusalOf(STAND_DOWN_KEY)).toBeUndefined();
    expect(refusalOf(`a${'b'.repeat(63)}`)).toBeUndefined();
  });
});

// @layer unit. S14 R12, R14, R15: the auth frame is strict, the kind grammar holds, and the daemon's frames parse.
import { describe, expect, it } from 'vitest';
import { BUS_KIND, BusAuthFrameSchema, BusFrameSchema } from './bus.ts';

const token = 'a1'.repeat(32);
const auth = (raw: unknown): boolean => BusAuthFrameSchema.safeParse(raw).success;

describe('BusAuthFrameSchema', () => {
  it('accepts type auth with a 64-hex token and refuses an extra key, a missing token, a non-string', () => {
    expect(auth({ type: 'auth', token })).toBe(true);

    expect(auth({ type: 'auth', token, extra: 1 })).toBe(false);
    expect(auth({ type: 'auth' })).toBe(false);
    expect(auth({ type: 'auth', token: 42 })).toBe(false);
    expect(auth({ type: 'hello', token })).toBe(false);
    expect(auth({ type: 'auth', token: token.slice(1) })).toBe(false);
  });
});

describe('BusKind', () => {
  it('accepts ninja.passed and refuses Ninja.x, ninja, ninja., a 70-character name', () => {
    expect(BUS_KIND.test('ninja.passed')).toBe(true);
    expect(BUS_KIND.test(`ninja.${'a'.repeat(64)}`)).toBe(true);

    expect(BUS_KIND.test('Ninja.x')).toBe(false);
    expect(BUS_KIND.test('ninja')).toBe(false);
    expect(BUS_KIND.test('ninja.')).toBe(false);
    expect(BUS_KIND.test(`ninja.${'a'.repeat(70)}`)).toBe(false);
  });
});

describe('BusFrameSchema', () => {
  it('parses hello, event and telemetry frames and refuses a non-JSON data value', () => {
    const ok = (raw: unknown): boolean => BusFrameSchema.safeParse(raw).success;

    expect(ok({ type: 'hello', protocol: 1, version: '0.1.0', revision: 'abc', seq: 0 })).toBe(
      true,
    );
    expect(
      ok({ type: 'event', seq: 1, at: 1, kind: 'ninja.passed', data: { a: [1, 'x', null] } }),
    ).toBe(true);
    expect(ok({ type: 'telemetry', seq: 2, at: 1, kind: 'log.line', data: {} })).toBe(true);

    expect(ok({ type: 'event', seq: 1, at: 1, kind: 'ninja.passed', data: { n: Infinity } })).toBe(
      false,
    );
    expect(ok({ type: 'hello', protocol: 2, version: '', revision: '', seq: 0 })).toBe(false);
  });
});

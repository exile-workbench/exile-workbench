// @layer unit. S7 R5, S32 R7 R8: one shape for the daemon's token (64 lower-case hex) and one for the origin a client calls (http://127.0.0.1:<port>), read by the bus, the pair message, the stored pairing and the extension's client.
import { describe, expect, it } from 'vitest';
import { PairMessageSchema } from '../browser-ext/pair.ts';
import { StoredPairingSchema } from '../browser-ext/storage.ts';
import { BusAuthFrameSchema } from '../hub/bus.ts';
import { DaemonOriginSchema, DaemonTokenSchema } from './daemon.ts';

const TOKEN = 'ab'.repeat(32);

describe('daemon shapes', () => {
  it('a token is exactly 64 lower-case hex; an origin is exactly http://127.0.0.1:<port>', () => {
    expect(DaemonTokenSchema.safeParse(TOKEN).success).toBe(true);
    for (const bad of [TOKEN.toUpperCase(), TOKEN.slice(1), `${TOKEN}0`, ` ${TOKEN}`]) {
      expect(DaemonTokenSchema.safeParse(bad).success, bad).toBe(false);
    }
    expect(DaemonOriginSchema.safeParse('http://127.0.0.1:17860').success).toBe(true);
    for (const bad of [
      'http://localhost:17860',
      'https://127.0.0.1:17860',
      'http://127.0.0.1',
      'http://127.0.0.1:17860/',
      'http://127.0.0.1:123456',
    ]) {
      expect(DaemonOriginSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('the bus auth frame, the pair message and the stored pairing refuse the same upper-cased token', () => {
    const upper = TOKEN.toUpperCase();
    expect(BusAuthFrameSchema.safeParse({ type: 'auth', token: upper }).success).toBe(false);
    expect(PairMessageSchema.safeParse({ kind: 'pair', token: upper }).success).toBe(false);
    expect(
      StoredPairingSchema.safeParse({ origin: 'http://127.0.0.1:1', token: upper }).success,
    ).toBe(false);
  });
});

// @layer unit. S11 R1, AC2: an authentication failure is quoted with one connect, a connect that never answers times out on the monotonic clock.
import { describe, expect, it } from 'vitest';
import { createFakeMono } from '../../test/fake-mono.ts';
import { createFakePg, oldPoe2Tables } from '../../test/fake-pg.ts';
import { openPgPort } from './client.ts';

describe('pg adapter', () => {
  it('an authentication failure exits 2 quoting the code and message with one connect, and a connect that never answers exits 2 after 10,000 ms of fake monotonic time', async () => {
    const mono = createFakeMono();
    const denied = createFakePg(oldPoe2Tables(), {
      connectError: { code: '28P01', message: 'password authentication failed for user "apt"' },
    });
    expect(
      await openPgPort({ client: denied.factory, clocks: mono, connectTimeoutMs: 10_000 }),
    ).toStrictEqual({
      ok: false,
      error: { code: 'pg.auth', detail: '28P01: password authentication failed for user "apt"' },
    });
    expect(denied.connects()).toBe(1);
    expect(denied.sent).toStrictEqual([]);

    const silent = createFakePg(oldPoe2Tables(), { hang: true });
    const state: { answer: unknown } = { answer: null };
    const opening = openPgPort({
      client: silent.factory,
      clocks: mono,
      connectTimeoutMs: 10_000,
    }).then((answer) => {
      state.answer = answer;
    });
    await mono.advanceAsync(9_999);
    expect(state.answer).toBeNull();
    await mono.advanceAsync(1);
    await opening;
    expect(state.answer).toStrictEqual({
      ok: false,
      error: { code: 'pg.timeout', detail: 'no connect within 10000 ms' },
    });
    expect(silent.connects()).toBe(1);
    expect(silent.ended()).toBe(true);
  });
});

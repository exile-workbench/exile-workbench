// @layer unit. S9 R23: reads in the calling thread keep the unknown-name, deadline, abort and longReads rules, timed on the fake monotonic clock.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import type { StoreLogger } from '../deps.ts';
import { wrapReadConnection } from '../read-conn.ts';
import { runInThread } from './in-thread.ts';
import { defineHeavyRead, type HeavyReadRegistry } from './types.ts';

type Warned = { readonly obj: object; readonly msg: string };

const setup = (): {
  readonly reads: ReturnType<typeof runInThread>;
  readonly longReads: () => number;
  readonly warned: readonly Warned[];
} => {
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(), mono);
  const warned: Warned[] = [];
  const logger: StoreLogger = {
    info: () => undefined,
    warn: (obj, msg) => {
      warned.push({ obj, msg });
    },
    error: () => undefined,
  };
  const conn = wrapReadConnection(fullSchemaDb(), clocks, logger);
  // Each test read spends `ms` of fake monotonic time, then answers the meta row count.
  const slow = defineHeavyRead({
    name: 'test.slow',
    sample: { ms: 0 },
    params: z.object({ ms: z.number() }),
    run: (db, { ms }) => {
      mono.advance(ms);
      return db.prepare('SELECT COUNT(*) FROM meta').pluck().get();
    },
  });
  const broken = defineHeavyRead({
    name: 'test.broken',
    sample: null,
    params: z.null(),
    run: (db) => db.prepare('SELECT nope FROM no_such_table').all(),
  });
  const registry: HeavyReadRegistry = { 'test.slow': slow, 'test.broken': broken };
  return { reads: runInThread({ conn, registry, clocks }), longReads: conn.longReads, warned };
};

describe('in-thread reads', () => {
  it('an unknown name answers store.read naming it, a read past its deadline on the fake monotonic clock answers store.read_timeout, an aborted signal answers store.read_aborted and a 1001 ms read raises longReads naming it', async () => {
    const { reads, longReads, warned } = setup();

    const unknown = await reads.run('test.nope', {});
    expect(unknown).toEqual({
      ok: false,
      error: { code: 'store.read', detail: 'unknown heavy read test.nope' },
    });
    const inherited = await reads.run('toString', {});
    expect(inherited.ok ? 'ok' : inherited.error.code).toBe('store.read');

    expect(await reads.run('test.slow', { ms: 500 }, { deadlineMs: 500 })).toEqual({
      ok: true,
      value: 0,
    });
    const late = await reads.run('test.slow', { ms: 501 }, { deadlineMs: 500 });
    expect(late.ok ? 'ok' : late.error.code).toBe('store.read_timeout');
    expect(late).not.toHaveProperty('value');
    const pastDefault = await reads.run('test.slow', { ms: 10_001 });
    expect(pastDefault.ok ? 'ok' : pastDefault.error.code).toBe('store.read_timeout');

    const controller = new AbortController();
    controller.abort();
    const aborted = await reads.run('test.slow', { ms: 0 }, { signal: controller.signal });
    expect(aborted.ok ? 'ok' : aborted.error.code).toBe('store.read_aborted');

    const before = longReads();
    const warnsBefore = warned.length;
    expect(await reads.run('test.slow', { ms: 1001 })).toEqual({ ok: true, value: 0 });
    expect(longReads()).toBe(before + 1);
    expect(warned.slice(warnsBefore)).toEqual([
      { obj: { query: 'test.slow', ms: 1001 }, msg: 'store long read' },
    ]);
  });

  it('a thrown SQLite error and refused params answer store.read naming the read', async () => {
    const { reads } = setup();
    const broken = await reads.run('test.broken', null);
    expect(broken.ok ? 'ok' : broken.error.code).toBe('store.read');
    expect(broken.ok ? '' : broken.error.detail).toMatch(/test\.broken.*no such table/u);
    const refused = await reads.run('test.slow', { ms: 'soon' });
    expect(refused.ok ? 'ok' : refused.error.code).toBe('store.read');
    expect(refused.ok ? '' : refused.error.detail).toContain('test.slow');
  });
});

// @layer unit. S9 R18-R22, R34: the read pool over fake workers, every bound proven on fake monotonic time.
import { describe, expect, it } from 'vitest';
import type { Result } from '@exile-workbench/contracts';
import { flush } from '@exile-workbench/config/testing';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { FakeWorkerPort } from '../../testing/fake-worker.ts';
import type { StoreLogger } from '../deps.ts';
import type { HeavyReadError } from '../errors.ts';
import { createReadPool, type ReadPool } from './pool.ts';

type ReadResult = Result<unknown, HeavyReadError>;
type Logged = { readonly obj: object; readonly msg: string };
type Box = { result: ReadResult | null; rejected?: unknown };

const setup = (
  size?: 1 | 2,
): {
  readonly pool: ReadPool;
  readonly port: FakeWorkerPort;
  readonly wall: FakeWallClock;
  readonly mono: FakeMonoClock;
  readonly longReads: { readonly name: string; readonly ms: number }[];
  readonly warned: Logged[];
  readonly errors: Logged[];
} => {
  const wall = new FakeWallClock(1_800_000_000_000);
  const mono = new FakeMonoClock();
  const port = new FakeWorkerPort();
  const longReads: { readonly name: string; readonly ms: number }[] = [];
  const warned: Logged[] = [];
  const errors: Logged[] = [];
  const logger: StoreLogger = {
    info: () => undefined,
    warn: (obj, msg) => {
      warned.push({ obj, msg });
    },
    error: (obj, msg) => {
      errors.push({ obj, msg });
    },
  };
  const pool = createReadPool({
    port,
    ...(size === undefined ? {} : { size }),
    clocks: fakeStoreClocks(wall, mono),
    logger,
    onLongRead: (name, ms) => {
      longReads.push({ name, ms });
    },
  });
  return { pool, port, wall, mono, longReads, warned, errors };
};

const track = (promise: Promise<ReadResult>): Box => {
  const box: Box = { result: null };
  promise.then(
    (result) => {
      box.result = result;
    },
    (error: unknown) => {
      box.rejected = error;
    },
  );
  return box;
};

const codeOf = (result: ReadResult | null): string => {
  if (result === null) {
    return 'pending';
  }
  return result.ok ? 'ok' : result.error.code;
};

const valueOf = (result: ReadResult | null): unknown => (result?.ok === true ? result.value : null);

const detailOf = (result: ReadResult | null): string =>
  result === null || result.ok ? '' : result.error.detail;

describe('read pool', () => {
  it('with one read running, the 65th of 65 calls answers store.read_busy at once and the other 64 finish first in first out', async () => {
    const { pool, port } = setup();
    const running = track(pool.run('test.read', 0));
    const waiting = Array.from({ length: 64 }, (_, i) => track(pool.run('test.read', i + 1)));

    const busy = await pool.run('test.read', 65);
    expect(codeOf(busy)).toBe('store.read_busy');
    expect(port.spawned).toHaveLength(1);

    const worker = port.worker(0);
    for (let i = 0; i <= 64; i += 1) {
      expect(worker.pending()[0]?.params).toBe(i);
      worker.answer(`v${String(i)}`);
    }
    await flush(10);
    expect(valueOf(running.result)).toBe('v0');
    expect(waiting.map((box) => valueOf(box.result))).toEqual(
      Array.from({ length: 64 }, (_, i) => `v${String(i + 1)}`),
    );
    expect(worker.posted.map((req) => req.params)).toEqual(Array.from({ length: 65 }, (_, i) => i));
  });

  it('after 15000 ms of fake monotonic idle no worker is held and the next read starts one and answers', async () => {
    const { pool, port, mono } = setup();
    const first = track(pool.run('test.read', 1));
    port.worker(0).answer('a');
    await flush(10);
    expect(valueOf(first.result)).toBe('a');
    expect(pool.workers()).toBe(1);

    mono.advance(14_999);
    expect(pool.workers()).toBe(1);
    mono.advance(1);
    expect(pool.workers()).toBe(0);
    expect(port.worker(0).terminated).toBe(true);

    const next = track(pool.run('test.read', 2));
    expect(port.spawned).toHaveLength(2);
    port.worker(1).answer('b');
    await flush(10);
    expect(valueOf(next.result)).toBe('b');
  });

  it('a read past its deadline answers store.read_timeout, its late answer reaches no caller and the next read answers from a new worker', async () => {
    const { pool, port, mono } = setup();
    port.ignoreTerminate = true;
    const slow = track(pool.run('test.read', 1));
    mono.advance(9_999);
    await flush(10);
    expect(codeOf(slow.result)).toBe('pending');
    mono.advance(1);
    await flush(10);
    expect(codeOf(slow.result)).toBe('store.read_timeout');
    expect(port.worker(0).terminated).toBe(true);

    const next = track(pool.run('test.read', 2));
    expect(port.spawned).toHaveLength(2);
    port.worker(0).answer('late');
    await flush(10);
    expect(codeOf(next.result)).toBe('pending');
    expect(codeOf(slow.result)).toBe('store.read_timeout');

    port.worker(1).answer('fresh');
    await flush(10);
    expect(valueOf(next.result)).toBe('fresh');
  });

  it('a worker exiting during a read answers store.read, and after three exits within 60000 ms every read answers store.read with read pool stopped and no fourth worker starts', async () => {
    const { pool, port, mono, errors } = setup();
    for (let i = 0; i < 3; i += 1) {
      const read = track(pool.run('test.read', i));
      port.worker(i).exit(1);
      await flush(10);
      expect(codeOf(read.result)).toBe('store.read');
      expect(detailOf(read.result)).toContain('exited');
      mono.advance(20_000);
    }

    for (let i = 0; i < 2; i += 1) {
      const stopped = await pool.run('test.read', 9);
      expect(codeOf(stopped)).toBe('store.read');
      expect(detailOf(stopped)).toContain('read pool stopped');
    }
    expect(port.spawned).toHaveLength(3);
    expect(pool.workers()).toBe(0);
    expect(errors.map((logged) => logged.msg)).toEqual(['store read pool stopped']);
  });

  it('a worker read of 1001 ms on its fake monotonic clock raises longReads by 1 with the name logged', async () => {
    const { pool, port, longReads, warned } = setup();
    const slow = track(pool.run('test.slow', null));
    port.worker(0).answer('x', 1001);
    const quick = track(pool.run('test.quick', null));
    port.worker(0).answer('y', 1000);
    await flush(10);

    expect(valueOf(slow.result)).toBe('x');
    expect(valueOf(quick.result)).toBe('y');
    expect(longReads).toEqual([{ name: 'test.slow', ms: 1001 }]);
    expect(warned).toEqual([{ obj: { query: 'test.slow', ms: 1001 }, msg: 'store long read' }]);
  });

  it('a 2 h wall clock jump back during a deadline wait and an idle wait still fires both on monotonic time', async () => {
    const { pool, port, wall, mono } = setup();
    const slow = track(pool.run('test.read', 1));
    wall.advance(-7_200_000);
    mono.advance(10_000);
    await flush(10);
    expect(codeOf(slow.result)).toBe('store.read_timeout');

    const next = track(pool.run('test.read', 2));
    port.worker(1).answer('b');
    await flush(10);
    expect(valueOf(next.result)).toBe('b');
    expect(pool.workers()).toBe(1);
    wall.advance(-7_200_000);
    mono.advance(15_000);
    expect(pool.workers()).toBe(0);
  });

  it('an aborted running read answers store.read_aborted at once and the next answers from a new worker, an aborted queued read leaves the queue with store.read_aborted, starts no worker and keeps the order behind it', async () => {
    const { pool, port } = setup();
    const running = new AbortController();
    const first = track(pool.run('test.read', 1, { signal: running.signal }));
    running.abort();
    await flush(10);
    expect(codeOf(first.result)).toBe('store.read_aborted');
    expect(port.worker(0).terminated).toBe(true);

    const second = track(pool.run('test.read', 2));
    expect(port.spawned).toHaveLength(2);
    const queued = new AbortController();
    const third = track(pool.run('test.read', 3, { signal: queued.signal }));
    const fourth = track(pool.run('test.read', 4));
    queued.abort();
    await flush(10);
    expect(codeOf(third.result)).toBe('store.read_aborted');
    expect(port.spawned).toHaveLength(2);

    port.worker(1).answer('two');
    port.worker(1).answer('four');
    await flush(10);
    expect(port.worker(1).posted.map((req) => req.params)).toEqual([2, 4]);
    expect(valueOf(second.result)).toBe('two');
    expect(valueOf(fourth.result)).toBe('four');
  });

  it('with two retired workers ignoring terminate the next call answers store.read_busy at once and once one exits the next call runs', async () => {
    const { pool, port } = setup();
    port.ignoreTerminate = true;
    for (let i = 0; i < 2; i += 1) {
      const abort = new AbortController();
      const read = track(pool.run('test.read', i, { signal: abort.signal }));
      abort.abort();
      await flush(10);
      expect(codeOf(read.result)).toBe('store.read_aborted');
    }
    expect(pool.workers()).toBe(2);

    const busy = await pool.run('test.read', 2);
    expect(codeOf(busy)).toBe('store.read_busy');
    expect(port.spawned).toHaveLength(2);

    port.worker(0).exit(1);
    const next = track(pool.run('test.read', 3));
    expect(port.spawned).toHaveLength(3);
    port.worker(2).answer('ran');
    await flush(10);
    expect(valueOf(next.result)).toBe('ran');
  });

  it('stop refuses new calls as closed, gives running calls 2000 ms of fake monotonic time and then terminates every worker', async () => {
    const { pool, port, mono } = setup();
    const running = track(pool.run('test.read', 1));
    const queued = track(pool.run('test.read', 2));
    const stopped = { done: false };
    const stopping = pool.stop().then(() => {
      stopped.done = true;
    });
    await flush(10);
    expect(codeOf(queued.result)).toBe('store.read');
    expect(detailOf(queued.result)).toContain('closed');
    const late = await pool.run('test.read', 3);
    expect(detailOf(late)).toContain('read pool closed');

    mono.advance(1_999);
    await flush(10);
    expect(codeOf(running.result)).toBe('pending');
    expect(stopped.done).toBe(false);
    expect(port.worker(0).terminated).toBe(false);
    mono.advance(1);
    await flush(10);
    expect(codeOf(running.result)).toBe('store.read');
    expect(stopped.done).toBe(true);
    expect(port.worker(0).terminated).toBe(true);
    expect(pool.workers()).toBe(0);
    expect(mono.pending()).toBe(0);
    await stopping;

    const second = setup();
    const answered = track(second.pool.run('test.read', 1));
    const secondStop = second.pool.stop();
    second.port.worker(0).answer('done');
    await secondStop;
    expect(valueOf(answered.result)).toBe('done');
    expect(second.port.worker(0).terminated).toBe(true);
    expect(second.mono.pending()).toBe(0);
  });

  it('stop resolves once the terminated worker exits, and after 1000 ms of fake monotonic time for a worker that never exits', async () => {
    const { pool, port, mono } = setup();
    port.ignoreTerminate = true;
    const read = track(pool.run('test.read', 1));
    port.worker(0).answer('done');
    await flush(10);
    expect(valueOf(read.result)).toBe('done');
    const stopped = { done: false };
    const stopping = pool.stop().then(() => {
      stopped.done = true;
    });
    await flush(10);
    expect(port.worker(0).terminated).toBe(true);
    expect(stopped.done).toBe(false);
    port.worker(0).exit(1);
    await flush(10);
    expect(stopped.done).toBe(true);
    expect(mono.pending()).toBe(0);
    await stopping;

    const stuck = setup();
    stuck.port.ignoreTerminate = true;
    track(stuck.pool.run('test.read', 1));
    stuck.port.worker(0).answer('done');
    const stuckStop = { done: false };
    const stuckStopping = stuck.pool.stop().then(() => {
      stuckStop.done = true;
    });
    stuck.mono.advance(999);
    await flush(10);
    expect(stuckStop.done).toBe(false);
    stuck.mono.advance(1);
    await flush(10);
    expect(stuckStop.done).toBe(true);
    await stuckStopping;
  });

  it('with size 2 and every worker ignoring terminate, reads timing out one after another leave at most two retired workers not exited and the next call answers store.read_busy', async () => {
    const { pool, port, mono } = setup(2);
    port.ignoreTerminate = true;
    const reads = [1000, 2000, 3000, 100_000].map((deadlineMs, n) =>
      track(pool.run('test.read', n, { deadlineMs })),
    );
    await flush(10);
    for (let i = 0; i < 3; i += 1) {
      await mono.advanceAsync(1000);
      await flush(10);
    }

    expect(port.spawned.filter((worker) => worker.terminated).length).toBeLessThanOrEqual(2);
    expect(pool.workers()).toBeLessThanOrEqual(2);
    expect(reads.slice(0, 2).map((read) => codeOf(read.result))).toEqual([
      'store.read_timeout',
      'store.read_timeout',
    ]);
    expect(codeOf(await pool.run('test.read', 9))).toBe('store.read_busy');
  });
});

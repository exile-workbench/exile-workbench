// Heavy reads in the calling thread (S9 R23, R35): the registered run on one read connection, timed through it, its deadline on the monotonic clock.
import type { Result } from '@exile-workbench/contracts';
import type { StoreClocks } from '../deps.ts';
import type { HeavyReadError } from '../errors.ts';
import type { ReadConnection } from '../read-conn.ts';
import type { HeavyReadRegistry, ReadOpts, Reads } from './types.ts';

const DEFAULT_DEADLINE_MS = 10_000;

type InThreadDeps = {
  readonly conn: ReadConnection;
  readonly registry: HeavyReadRegistry;
  readonly clocks: StoreClocks;
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const fail = (code: HeavyReadError['code'], detail: string): Result<never, HeavyReadError> => ({
  ok: false,
  error: { code, detail },
});

const answer = (
  deps: InThreadDeps,
  call: { readonly name: string; readonly params: unknown },
  opts: ReadOpts,
): Result<unknown, HeavyReadError> => {
  const { name, params } = call;
  const read = Object.hasOwn(deps.registry, name) ? deps.registry[name] : undefined;
  if (read === undefined) {
    return fail('store.read', `unknown heavy read ${name}`);
  }
  if (opts.signal?.aborted === true) {
    return fail('store.read_aborted', `heavy read ${name} aborted`);
  }
  const deadlineMs = opts.deadlineMs ?? DEFAULT_DEADLINE_MS;
  const start = deps.clocks.monoMs();
  let value: unknown;
  try {
    value = deps.conn.timed(name, (db) => read.run(db, params));
  } catch (error) {
    return fail('store.read', `heavy read ${name}: ${messageOf(error)}`);
  }
  const ms = deps.clocks.monoMs() - start;
  // A synchronous read cannot be stopped mid-step: its late value is dropped.
  return ms > deadlineMs
    ? fail(
        'store.read_timeout',
        `heavy read ${name} took ${String(ms)} ms, over ${String(deadlineMs)} ms`,
      )
    : { ok: true, value };
};

/** Reads on `conn` in this thread: the same unknown-name, deadline and longReads rules as the pool. */
export const runInThread = (deps: InThreadDeps): Reads => ({
  run: async (name, params, opts = {}) => Promise.resolve(answer(deps, { name, params }, opts)),
});

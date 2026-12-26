// The node worker port (S9 R18), an Adapter from node:worker_threads to WorkerPort: each spawn starts the read worker at `url` on `path`, unref'd while it runs no read.
import { Worker } from 'node:worker_threads';
import { z } from 'zod';
import type { ReadAnswer, WorkerHandle, WorkerPort } from './protocol.ts';

type NodeWorkerPortOptions = {
  /** The worker entry: handed in by the composition root or the test, never built from import.meta.url here. */
  readonly url: URL;
  readonly path: string;
};

const AnswerSchema: z.ZodType<ReadAnswer> = z.union([
  z.object({ id: z.number(), ok: z.literal(true), value: z.unknown(), ms: z.number() }).readonly(),
  z
    .object({ id: z.number(), ok: z.literal(false), message: z.string(), ms: z.number() })
    .readonly(),
]);

const IdSchema = z.object({ id: z.number() });

// A malformed answer that still names its id fails that read, one with no id reaches no caller.
const answerOf = (message: unknown): ReadAnswer | null => {
  const answer = AnswerSchema.safeParse(message);
  if (answer.success) {
    return answer.data;
  }
  const named = IdSchema.safeParse(message);
  return named.success
    ? { id: named.data.id, ok: false, message: 'read worker sent a malformed answer', ms: 0 }
    : null;
};

const handleOf = (worker: Worker): WorkerHandle => {
  let running = 0;
  worker.unref();
  // A worker 'error' is followed by its 'exit', which the pool reads: the listener only keeps it from throwing.
  worker.on('error', () => undefined);
  worker.on('message', () => {
    running = Math.max(0, running - 1);
    if (running === 0) {
      worker.unref();
    }
  });
  return {
    post: (req) => {
      worker.postMessage(req);
      running += 1;
      worker.ref();
    },
    onAnswer: (fn) => {
      worker.on('message', (message: unknown) => {
        const answer = answerOf(message);
        if (answer !== null) {
          fn(answer);
        }
      });
    },
    onExit: (fn) => {
      worker.once('exit', fn);
    },
    terminate: () => {
      // The exit code reaches the pool through 'exit': the promise carries nothing more.
      worker.terminate().catch(() => undefined);
    },
  };
};

/** Starts one `new Worker(url, { workerData: { path } })` per spawn. */
export const createNodeWorkerPort = (opts: NodeWorkerPortOptions): WorkerPort => ({
  spawn: () => handleOf(new Worker(opts.url, { workerData: { path: opts.path } })),
});

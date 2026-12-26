// The read worker's thread entry (S9 R18, R21): opens workerData.path as the read connection does and answers each ReadRequest from HEAVY_READS, timed on this thread's monotonic clock.
import { parentPort, workerData, type MessagePort } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { z } from 'zod';
import type { ReadAnswer } from './protocol.ts';
import { HEAVY_READS } from './registry.ts';
import type { HeavyReadRegistry } from './types.ts';

// The worker's only input shape: the state file's path, nothing else.
const WorkerDataSchema = z.object({ path: z.string().min(1) }).strict();

const RequestSchema = z.object({ id: z.number(), name: z.string(), params: z.unknown() });

type AnswerDeps = {
  readonly db: Database.Database;
  readonly registry: HeavyReadRegistry;
  readonly now: () => number;
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const refused = (id: number, message: string, ms: number): ReadAnswer => ({
  id,
  ok: false,
  message,
  ms,
});

/** Opens `path` read-only with `query_only=1`, as openReadConnection does (S5 R25): a missing file throws and none is made. */
export const openWorkerDb = (path: string): Database.Database => {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    db.pragma('query_only = 1');
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
};

/** Answers one posted message and never throws: a refused request, an unknown name or a thrown read is an `ok: false` answer. */
export const answerRequest = (deps: AnswerDeps, message: unknown): ReadAnswer => {
  const start = deps.now();
  const elapsed = (): number => deps.now() - start;
  const request = RequestSchema.safeParse(message);
  if (!request.success) {
    // No id to answer: the pool drops an id it never posted, the caller's deadline answers it.
    return refused(-1, `read worker: request refused: ${request.error.message}`, elapsed());
  }
  const { id, name, params } = request.data;
  const read = Object.hasOwn(deps.registry, name) ? deps.registry[name] : undefined;
  if (read === undefined) {
    return refused(id, `unknown heavy read ${name}`, elapsed());
  }
  try {
    const value = read.run(deps.db, params);
    return { id, ok: true, value, ms: elapsed() };
  } catch (error) {
    return refused(id, `heavy read ${name}: ${messageOf(error)}`, elapsed());
  }
};

const post = (port: MessagePort, answer: ReadAnswer): void => {
  try {
    port.postMessage(answer);
  } catch (error) {
    port.postMessage(
      refused(answer.id, `read worker: answer not cloneable: ${messageOf(error)}`, answer.ms),
    );
  }
};

const serve = (port: MessagePort, data: unknown): void => {
  const { path } = WorkerDataSchema.parse(data);
  const db = openWorkerDb(path);
  const close = (): void => {
    if (db.open) {
      db.close();
    }
  };
  port.once('close', close);
  process.once('exit', close);
  const deps: AnswerDeps = {
    db,
    registry: HEAVY_READS,
    // eslint-disable-next-line no-restricted-properties -- a worker read is timed on its own thread's monotonic clock (S9 R21)
    now: () => performance.now(),
  };
  port.on('message', (message: unknown) => {
    post(port, answerRequest(deps, message));
  });
};

if (parentPort !== null) {
  serve(parentPort, workerData);
}

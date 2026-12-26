// The read pool's message shapes and worker port (S9 R18, R21): the pool talks to a worker only through these, so it runs over a fake one in unit tests.

/** One heavy read posted to a worker. `id` is unique per pool. */
export type ReadRequest = {
  readonly id: number;
  readonly name: string;
  readonly params: unknown;
};

/** A worker's answer to the request `id`. `ms` is the read's time on the worker's own monotonic clock (R21). */
export type ReadAnswer =
  | { readonly id: number; readonly ok: true; readonly value: unknown; readonly ms: number }
  | { readonly id: number; readonly ok: false; readonly message: string; readonly ms: number };

/** One started worker. `onExit` fires once, after `terminate()` or on its own. */
export type WorkerHandle = {
  readonly post: (req: ReadRequest) => void;
  readonly onAnswer: (fn: (answer: ReadAnswer) => void) => void;
  readonly onExit: (fn: (code: number) => void) => void;
  readonly terminate: () => void;
};

/** Starts workers: the node adapter (Task 13) or `FakeWorkerPort` in tests. */
export type WorkerPort = {
  readonly spawn: () => WorkerHandle;
};

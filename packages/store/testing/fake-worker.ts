// A hand-driven worker port for read pool tests (S9 R18-R20): a worker answers, fails and exits on demand, and may ignore terminate.
import type {
  ReadAnswer,
  ReadRequest,
  WorkerHandle,
  WorkerPort,
} from '../src/read-worker/protocol.ts';

export class FakeWorker implements WorkerHandle {
  public readonly posted: ReadRequest[] = [];
  public terminated = false;
  private readonly answerFns: ((answer: ReadAnswer) => void)[] = [];
  private readonly exitFns: ((code: number) => void)[] = [];
  private answeredCount = 0;
  private exited = false;
  private readonly ignoresTerminate: () => boolean;

  public constructor(ignoresTerminate: () => boolean) {
    this.ignoresTerminate = ignoresTerminate;
  }

  public readonly post = (req: ReadRequest): void => {
    this.posted.push(req);
  };

  public readonly onAnswer = (fn: (answer: ReadAnswer) => void): void => {
    this.answerFns.push(fn);
  };

  public readonly onExit = (fn: (code: number) => void): void => {
    this.exitFns.push(fn);
  };

  /** Exits with code 1 at once, unless the port says to ignore it. */
  public readonly terminate = (): void => {
    this.terminated = true;
    if (!this.ignoresTerminate()) {
      this.exit(1);
    }
  };

  /** Requests posted and not yet answered, oldest first. */
  public pending(): readonly ReadRequest[] {
    return this.posted.slice(this.answeredCount);
  }

  /** Answers the oldest pending request with `value`, timed `ms` on the worker's clock. */
  public answer(value: unknown, ms = 1): void {
    const req = this.nextPending();
    this.emit({ id: req.id, ok: true, value, ms });
  }

  /** Answers the oldest pending request with a refusal. */
  public fail(message: string, ms = 1): void {
    const req = this.nextPending();
    this.emit({ id: req.id, ok: false, message, ms });
  }

  /** Fires the exit listeners once. */
  public exit(code: number): void {
    if (this.exited) {
      return;
    }
    this.exited = true;
    for (const fn of this.exitFns) {
      fn(code);
    }
  }

  private nextPending(): ReadRequest {
    const req = this.posted[this.answeredCount];
    if (req === undefined) {
      throw new Error('fake worker: no pending request to answer');
    }
    this.answeredCount += 1;
    return req;
  }

  private emit(answer: ReadAnswer): void {
    for (const fn of this.answerFns) {
      fn(answer);
    }
  }
}

export class FakeWorkerPort implements WorkerPort {
  public readonly spawned: FakeWorker[] = [];
  /** Workers spawned while this is set ignore `terminate()` and exit only through `exit()`. */
  public ignoreTerminate = false;

  public readonly spawn = (): FakeWorker => {
    const ignores = this.ignoreTerminate;
    const worker = new FakeWorker(() => ignores);
    this.spawned.push(worker);
    return worker;
  };

  /** The worker spawned `index`-th, from 0. */
  public worker(index: number): FakeWorker {
    const worker = this.spawned[index];
    if (worker === undefined) {
      throw new Error(
        `fake worker port: no worker ${String(index)}, ${String(this.spawned.length)} spawned`,
      );
    }
    return worker;
  }
}

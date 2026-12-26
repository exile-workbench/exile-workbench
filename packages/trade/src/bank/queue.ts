// The bank's wait queue (R11): click first, then agent and background as one FIFO by arrival `seq`.
import type { Family, Priority } from '@exile-workbench/contracts';

/** 0 = click, 1 = agent and background (one FIFO). A lower number is the higher rank. */
export type QueueRank = 0 | 1;

/** What the queue reads of a job. The pump (Task 18) extends it with its own fields. */
export type QueueJob = {
  readonly rank: QueueRank;
  /** Arrival sequence, unique and increasing. Never a timestamp (R11). */
  readonly seq: number;
  readonly family: Family;
  /** Monotonic ms, `null` for background (R17). */
  readonly deadline: number | null;
  readonly signal: AbortSignal;
};

export type Queue<J extends QueueJob> = {
  push: (job: J) => void;
  /** True when the job was queued. */
  remove: (job: J) => boolean;
  /** The jobs of `job`'s family served before it: a higher rank, or an equal rank with a lower `seq` (R17). */
  ahead: (job: J) => readonly J[];
  /** Removes and returns, in serve order, every job matching `pred` (R14, R29, R31). */
  evictWhere: (pred: (job: J) => boolean) => readonly J[];
  /** Every queued job in serve order (R11). A copy: the pump may remove while it walks it. */
  serveOrder: () => readonly J[];
  size: () => number;
};

export const rankOf = (priority: Priority): QueueRank => (priority === 'click' ? 0 : 1);

const servedBefore = (a: QueueJob, b: QueueJob): boolean =>
  a.rank < b.rank || (a.rank === b.rank && a.seq < b.seq);

export const createQueue = <J extends QueueJob>(): Queue<J> => {
  // Kept in serve order: insertion is O(n), the queue holds tens of jobs at most.
  const jobs: J[] = [];

  const push = (job: J): void => {
    const at = jobs.findIndex((queued) => servedBefore(job, queued));
    if (at === -1) {
      jobs.push(job);
    } else {
      jobs.splice(at, 0, job);
    }
  };

  const remove = (job: J): boolean => {
    const at = jobs.indexOf(job);
    if (at === -1) {
      return false;
    }
    jobs.splice(at, 1);
    return true;
  };

  const ahead = (job: J): readonly J[] =>
    jobs.filter(
      (queued) => queued !== job && queued.family === job.family && servedBefore(queued, job),
    );

  const evictWhere = (pred: (job: J) => boolean): readonly J[] => {
    const evicted = jobs.filter((job) => pred(job));
    const kept = jobs.filter((job) => !evicted.includes(job));
    jobs.splice(0, jobs.length, ...kept);
    return evicted;
  };

  const serveOrder = (): readonly J[] => [...jobs];

  return { push, remove, ahead, evictWhere, serveOrder, size: () => jobs.length };
};

// Repair from the archive (S9 R27, R28): every derived row of every day file from `from` through the writer, one archive line per op, store-rejected keys skipped, an unfinished run reported as incomplete.
import type Database from 'better-sqlite3';
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import type { ArchiveFs } from '../archive/port.ts';
import type { StoreClocks, StoreLogger } from '../deps.ts';
import type { StoreWriteError } from '../errors.ts';
import type { Writer, WriteResult } from '../writer/writer.ts';
import { readLinesPaced, type PacedLine } from './chunks.ts';
import { deriveOp, type DerivedOp, type Deriver, type DerivedRow } from './deriver.ts';
import { DERIVERS } from './derivers.ts';
import { archiveKey, ordinal, readRejectedKeys } from './rejected.ts';

export type RebuildDeps = {
  readonly writer: Pick<Writer, 'submit'>;
  readonly archiveFs: ArchiveFs;
  readonly readDb: Database.Database;
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
  readonly yieldMacrotask: () => Promise<void>;
  /** Checked before each chunk and each op (R29): true reads and queues nothing more. */
  readonly stopped: () => boolean;
  /** Defaults to DERIVERS. */
  readonly derivers?: readonly Deriver<DerivedRow>[];
};

type RepairFile = { readonly file: string; readonly inserted: number };
type RepairRefusal = {
  readonly file: string;
  readonly offset: number;
  readonly error: StoreWriteError;
};
/** Set when the run did not finish: a later repair or unclean start resumes, every op is idempotent (R27). */
type RepairIncomplete = {
  readonly reason: string;
  readonly file: string | null;
  readonly offset: number | null;
};

export type RepairReport = {
  readonly files: readonly RepairFile[];
  readonly refused: readonly RepairRefusal[];
  readonly incomplete: RepairIncomplete | null;
};

/** One deriver's run over its streams' day files at or after `from` (`null` = every file). */
export type RepairPlan = { readonly deriver: Deriver<DerivedRow>; readonly from: string | null };

const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/u;
const REJECTED_FILE = /^store-rejected: (store-rejected\/[^:\s]+): /u;
// R28: a queue_full answer waits 1000 ms, doubling to at most 30000 ms, at most 10 tries per op.
const FIRST_WAIT_MS = 1000;
const MAX_WAIT_MS = 30_000;
const MAX_TRIES = 10;

type Work = {
  readonly deriver: Deriver<DerivedRow>;
  readonly rejected: ReadonlySet<string>;
  readonly file: string;
};

const codeOf = (error: unknown): string =>
  error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : 'unknown';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const wait = async (clocks: StoreClocks, ms: number): Promise<void> =>
  new Promise<void>((resolve) => {
    clocks.setTimeout(resolve, ms);
  });

const dayFiles = async (
  fs: ArchiveFs,
  stream: string,
  from: string | null,
): Promise<readonly string[]> =>
  (await fs.list(stream))
    .map((name) => DAY_FILE.exec(name)?.[1])
    .filter((day): day is string => day !== undefined && (from === null || day >= from))
    .toSorted(ordinal)
    .map((day) => `${stream}/${day}.jsonl`);

class Incomplete extends Error {
  public readonly incomplete: RepairIncomplete;

  public constructor(incomplete: RepairIncomplete, cause: unknown) {
    super(incomplete.reason, { cause });
    this.incomplete = incomplete;
  }
}

/** D6: an unreadable store-rejected file stops the run before any op, its file named. */
const rejectedOf = async (deps: RebuildDeps, plan: RepairPlan): Promise<ReadonlySet<string>> => {
  try {
    return await readRejectedKeys({
      fs: deps.archiveFs,
      from: plan.from,
      table: plan.deriver.table,
      clocks: deps.clocks,
      yieldMacrotask: deps.yieldMacrotask,
      stopped: deps.stopped,
    });
  } catch (error) {
    const file = REJECTED_FILE.exec(messageOf(error))?.[1] ?? null;
    const reason = `store-rejected unreadable: ${codeOf(error)}`;
    throw new Incomplete({ reason, file, offset: null }, error);
  }
};

/** Every file of every plan with its deriver and rejected keys, read before any op runs. */
const workOf = async (deps: RebuildDeps, plans: readonly RepairPlan[]): Promise<Work[]> => {
  const work: Work[] = [];
  for (const plan of plans) {
    const rejected = await rejectedOf(deps, plan);
    for (const stream of plan.deriver.streams) {
      try {
        const files = await dayFiles(deps.archiveFs, stream, plan.from);
        work.push(...files.map((file) => ({ deriver: plan.deriver, rejected, file })));
      } catch (error) {
        const reason = `archive list unreadable: ${codeOf(error)}`;
        throw new Incomplete({ reason, file: stream, offset: null }, error);
      }
    }
  }
  return work;
};

/** R28: only store.queue_full is retried, on the injected clock. 'stopped' when stopped() turned true before a try. */
const submitRetried = async (
  deps: RebuildDeps,
  op: DerivedOp,
): Promise<WriteResult | 'stopped'> => {
  let waitMs = FIRST_WAIT_MS;
  for (let tries = 1; ; tries += 1) {
    if (deps.stopped()) {
      return 'stopped';
    }
    const result = await deps.writer.submit(op);
    if (result.ok || result.error.code !== 'store.queue_full' || tries >= MAX_TRIES) {
      return result;
    }
    await wait(deps.clocks, waitMs);
    waitMs = Math.min(waitMs * 2, MAX_WAIT_MS);
  }
};

/** One run: the files read, the refused ops and why it did not finish. */
class RepairRun {
  private readonly deps: RebuildDeps;
  private readonly files: { readonly file: string; inserted: number }[] = [];
  private readonly refused: RepairRefusal[] = [];
  private incomplete: RepairIncomplete | null = null;

  public constructor(deps: RebuildDeps) {
    this.deps = deps;
  }

  public async run(plans: readonly RepairPlan[]): Promise<RepairReport> {
    try {
      await this.runWork(await workOf(this.deps, plans));
    } catch (error) {
      const last = this.files.at(-1)?.file ?? null;
      this.incomplete =
        error instanceof Incomplete
          ? error.incomplete
          : { reason: `repair failed: ${messageOf(error)}`, file: last, offset: null };
      this.deps.logger.warn({ ...this.incomplete }, 'rebuild.repair_incomplete');
    }
    return {
      files: this.files.map(({ file, inserted }) => ({ file, inserted })),
      refused: this.refused,
      incomplete: this.incomplete,
    };
  }

  private async runWork(work: readonly Work[]): Promise<void> {
    for (const [i, item] of work.entries()) {
      if (this.deps.stopped()) {
        this.incomplete = { reason: 'stopped', file: item.file, offset: null };
      } else {
        await this.repairFile(item);
      }
      if (this.incomplete !== null) {
        const filesLeft = work.slice(i).map((left) => left.file);
        this.deps.logger.warn({ ...this.incomplete, filesLeft }, 'rebuild.repair_incomplete');
        return;
      }
    }
  }

  private async repairFile(work: Work): Promise<void> {
    const count = { file: work.file, inserted: 0 };
    this.files.push(count);
    const answer = await readLinesPaced({
      fs: this.deps.archiveFs,
      file: work.file,
      clocks: this.deps.clocks,
      yieldMacrotask: this.deps.yieldMacrotask,
      stopped: () => this.incomplete !== null || this.deps.stopped(),
      onLines: async (lines) => {
        for (const line of lines) {
          count.inserted += await this.feedLine(work, line);
        }
      },
    });
    if (answer === 'stopped' && this.incomplete === null) {
      this.incomplete = { reason: 'stopped', file: work.file, offset: null };
    } else if (typeof answer !== 'string' && !answer.ok) {
      const reason = `${answer.error.code} ${answer.error.detail}`;
      this.incomplete = { reason, file: work.file, offset: null };
    }
  }

  /** One line, one op, its submit awaited before the next line. A rejected-key line is skipped (AC35). */
  private async feedLine(work: Work, line: PacedLine): Promise<number> {
    if (this.incomplete !== null || work.rejected.has(archiveKey(line.ref.file, line.ref.offset))) {
      return 0;
    }
    const record = parseJson(line.text, z.unknown(), 'ArchiveLine');
    if (!record.ok) {
      return 0;
    }
    const op = deriveOp(work.deriver, work.deriver.derive(record.value, line.ref), line.ref);
    if (op === null) {
      return 0;
    }
    return this.settle(line, await submitRetried(this.deps, op), op);
  }

  /** Rows the op inserted, read after its submit resolved. A refused op is recorded, the run goes on. */
  private settle(line: PacedLine, answer: WriteResult | 'stopped', op: DerivedOp): number {
    const { file, offset } = line.ref;
    if (answer === 'stopped') {
      this.incomplete = { reason: 'stopped', file, offset };
      return 0;
    }
    if (answer.ok) {
      return op.inserted();
    }
    if (answer.error.code === 'store.queue_full') {
      const reason = `store.queue_full after ${String(MAX_TRIES)} tries: ${answer.error.detail}`;
      this.incomplete = { reason, file, offset };
      return 0;
    }
    if (answer.error.code === 'store.corrupt') {
      // A halted writer refuses every later op: the run stops here, it does not read the rest.
      this.incomplete = { reason: `store.corrupt ${answer.error.detail}`, file, offset };
      return 0;
    }
    this.refused.push({ file, offset, error: answer.error });
    return 0;
  }
}

/** The loop repair and the tail repair share (R28, R29). A throw becomes `incomplete`, never a success. */
export const runRepair = async (
  deps: RebuildDeps,
  plans: readonly RepairPlan[],
): Promise<RepairReport> => new RepairRun(deps).run(plans);

/** R28: every deriver's day files from `from`, rows inserted per file. */
export const repairFromArchive = async (
  deps: RebuildDeps,
  from: string | null,
): Promise<RepairReport> =>
  runRepair(
    deps,
    (deps.derivers ?? DERIVERS).map((deriver) => ({ deriver, from })),
  );

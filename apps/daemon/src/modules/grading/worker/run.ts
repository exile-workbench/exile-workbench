// The grading run (S18 R3-R5, R7, R12, R26, R27, S30 R7-R9): five steps with every port injected, `progress k/5` on stdout, JSON lines on stderr, exit 0, 1 or 2.
import { createHash } from 'node:crypto';
// eslint-disable-next-line no-restricted-imports -- R5 sweeps the run's scratch folder, R7 reads the rule folder
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { constants } from 'node:os';
import { join } from 'node:path';
import { parseJsonText } from '@exile-workbench/contracts';
import {
  buildReport,
  checkRule,
  runStamp,
  type GradeReport,
  type TruthRule,
} from '@exile-workbench/pricing';
import { snapshotStateFile, type StoreClocks } from '@exile-workbench/store';
import {
  CAP_BYTES,
  compactArchive,
  createNodeArchiveFs,
  openDuckDb,
  openReadConnection,
  type GradingDb,
  type ReadConnection,
} from '@exile-workbench/store/duckdb';
import { parseArgs, pathsOf, type GradingArgs } from './args.ts';
import { gradeStep } from './grade-step.ts';
import { writeReport, type ReportFs } from './report-file.ts';

export type RunDeps = {
  readonly argv: readonly string[];
  readonly now: () => number;
  readonly clocks: StoreClocks;
  readonly yieldMacrotask: () => Promise<void>;
  /** 32 hex digits from 16 random bytes. */
  readonly runId: () => string;
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
  readonly setPriority: (priority: number) => void;
  /** The snapshot seam (an open spy in AC13); the real one by default. */
  readonly snapshot?: typeof snapshotStateFile;
  readonly openRead?: typeof openReadConnection;
  /** The exit sweep's remover (a throwing one in the cleanup test); `node:fs/promises` rm by default. */
  readonly rm?: typeof rm;
  /** The sweep's and the report's file calls (the spy of S30 AC9); `node:fs/promises` by default. */
  readonly fs?: ReportFs & {
    readonly readdir: (path: string) => Promise<string[]>;
    readonly rm: (
      path: string,
      o: { readonly recursive?: boolean; readonly force?: boolean },
    ) => Promise<void>;
  };
};

export type ExitCode = 0 | 1 | 2;

/** A step that did not run (exit 2) or failed after it started (exit 1). */
class StepStop extends Error {
  public readonly exit: 1 | 2;
  public readonly code: string;
  public constructor(exit: 1 | 2, code: string, detail: string) {
    super(detail);
    this.exit = exit;
    this.code = code;
  }
}

type Log = (level: 30 | 40 | 50, code: string, fields?: Record<string, unknown>) => void;

const logOf =
  (deps: RunDeps): Log =>
  (level, code, fields = {}) => {
    deps.stderr(JSON.stringify({ level, code, ...fields }));
  };

const silentStore = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const;

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** R7: the lock and every rule file of `--rules`, checked by pricing's pure checkRule. */
const ruleNames = async (dir: string): Promise<readonly string[]> => {
  try {
    const names = await readdir(dir);
    if (!names.includes('rules.lock.json')) {
      throw new Error(`${dir} holds no rules.lock.json`);
    }
    return names;
  } catch (error) {
    throw new StepStop(
      2,
      'grading.rule-unlocked',
      error instanceof Error ? error.message : String(error),
    );
  }
};

const ruleStep = async ({
  rules: dir,
  game,
}: GradingArgs): Promise<{
  readonly rule: TruthRule;
  readonly file: string;
  readonly sha256: string;
}> => {
  const names = await ruleNames(dir);
  const lock = parseJsonText(await readFile(join(dir, 'rules.lock.json'), 'utf8'));
  const files = new Map<string, Uint8Array>();
  for (const name of names.filter((n) => n.startsWith('truth-rule-v'))) {
    files.set(name, await readFile(join(dir, name)));
  }
  const checked = checkRule({ lock: lock.ok ? lock.value : null, files, sha256 });
  if (!checked.ok) {
    throw new StepStop(2, checked.error.code, checked.error.detail);
  }
  // D-S30X-4: a run never grades under the other game's rule.
  const { file, rule } = checked.value;
  if (rule.game !== game) {
    throw new StepStop(
      2,
      'grading.rule-invalid',
      `${file}: a ${rule.game} rule, the run grades ${game}`,
    );
  }
  return checked.value;
};

/** R5: every file and folder in the run's scratch folder removed before step 1. */
const sweep = async (tmp: string, deps: RunDeps): Promise<void> => {
  const fs = deps.fs ?? { mkdir, readdir, rm };
  await fs.mkdir(tmp, { recursive: true });
  for (const name of await fs.readdir(tmp)) {
    await fs.rm(join(tmp, name), { recursive: true, force: true });
  }
};

/** The exit's remover. */
const removerOf = (deps: RunDeps) => deps.rm ?? deps.fs?.rm ?? rm;

/** What runs at exit, last opened first (R5). */
type Exits = (() => void | Promise<void>)[];

const openDb = async (tmp: string): Promise<GradingDb> => {
  const opened = await openDuckDb({ tempDir: join(tmp, 'duckdb') });
  if (!opened.ok) {
    throw new StepStop(1, 'grading.duckdb', opened.error.detail);
  }
  return opened.value;
};

/** R12: the copy is the only file the child reads; a missing or refused source did not run. */
const snapshotStep = async (
  deps: RunDeps,
  args: GradingArgs,
  copy: string,
): Promise<ReadConnection> => {
  const snapshot = deps.snapshot ?? snapshotStateFile;
  const taken = await snapshot({
    source: pathsOf(args).state,
    dest: copy,
    signal: new AbortController().signal,
  });
  if (!taken.ok) {
    throw new StepStop(
      taken.error.cause === 'source' ? 2 : 1,
      'grading.snapshot',
      taken.error.detail,
    );
  }
  const conn = (deps.openRead ?? openReadConnection)(copy, deps.clocks, silentStore);
  if (!conn.ok) {
    throw new StepStop(1, 'grading.snapshot', conn.error.detail);
  }
  return conn.value;
};

type Steps = {
  readonly deps: RunDeps;
  readonly args: GradingArgs;
  readonly log: Log;
  readonly exits: Exits;
};

const runSteps = async ({ deps, args, exits }: Steps): Promise<Record<string, unknown>> => {
  const startedAt = deps.now();
  const runId = deps.runId();
  const { tmp, archive: archiveRoot } = pathsOf(args);
  await sweep(tmp, deps);
  const rule = await ruleStep(args);
  deps.stdout('progress 1/5');
  const db = await openDb(tmp);
  exits.push(() => {
    db.close();
  });
  const io = {
    fs: createNodeArchiveFs(archiveRoot),
    clocks: deps.clocks,
    yieldMacrotask: deps.yieldMacrotask,
  };
  const parquet = await compactArchive({
    db,
    archiveRoot,
    nowMs: deps.now(),
    capBytes: CAP_BYTES,
    ...io,
  });
  deps.stdout('progress 2/5');
  const copy = join(tmp, `state-${args.game}-${runId}.db`);
  const remove = removerOf(deps);
  exits.push(async () => remove(copy, { force: true }));
  const conn = await snapshotStep(deps, args, copy);
  exits.push(() => {
    conn.close();
  });
  deps.stdout('progress 3/5');
  const graded = await gradeStep({
    game: args.game,
    db,
    conn,
    league: args.league,
    rule: rule.rule,
    archiveRoot,
    ...io,
  });
  deps.stdout('progress 4/5');
  const report: GradeReport = buildReport({
    game: args.game,
    league: args.league,
    at: startedAt,
    rule: { file: rule.file, sha256: rule.sha256 },
    sources: graded.sources,
    window: graded.window,
    parquet: { ...parquet, stale: graded.stale },
    absentTables: graded.absentTables,
    bar: rule.rule.bar,
    worst: rule.rule.worst,
    ...(rule.rule.repeats === undefined ? {} : { shuffle: rule.rule.repeats.shuffle }),
    ruleSources: rule.rule.sources,
  });
  return reportStep({ deps, args }, report, runStamp(startedAt, runId));
};

/** R26: the report file. Its `grading.report` line waits until after the clean-up, so it stays the last stderr line (R27). */
const reportStep = async (
  at: { readonly deps: RunDeps; readonly args: GradingArgs },
  report: GradeReport,
  stamp: string,
): Promise<Record<string, unknown>> => {
  const { deps, args } = at;
  const file = await writeReport({
    dataDir: args.dataDir,
    stamp,
    report,
    ...(deps.fs === undefined ? {} : { fs: deps.fs }),
  });
  deps.stdout('progress 5/5');
  return {
    file,
    sha256: report.rule.sha256,
    sampleSize: report.sampleSize,
    graded: report.graded,
  };
};

const detailOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** R5: the snapshot copy and DuckDB's temp folder go at exit, whatever the outcome. A step that throws is one warn: the exit code stands. */
const cleanUp = async (at: Steps): Promise<void> => {
  const remove = removerOf(at.deps);
  const tempDir = join(pathsOf(at.args).tmp, 'duckdb');
  const steps = [
    ...at.exits.toReversed(),
    async () => remove(tempDir, { recursive: true, force: true }),
  ];
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      at.log(40, 'grading.cleanup', { detail: detailOf(error) });
    }
  }
};

const lowPriority = (deps: RunDeps, log: Log): void => {
  try {
    deps.setPriority(constants.priority.PRIORITY_LOW);
  } catch (error) {
    log(40, 'grading.priority', { detail: error instanceof Error ? error.message : String(error) });
  }
};

const exitOf = (error: unknown, log: Log): ExitCode => {
  if (error instanceof StepStop) {
    log(50, error.code, { detail: error.message });
    return error.exit;
  }
  log(50, 'grading.failed', { detail: error instanceof Error ? error.message : String(error) });
  return 1;
};

export const runGrading = async (deps: RunDeps): Promise<ExitCode> => {
  const log = logOf(deps);
  const args = parseArgs(deps.argv);
  if (!args.ok) {
    log(50, 'grading.args', { detail: args.error });
    return 2;
  }
  lowPriority(deps, log);
  const steps: Steps = { deps, args: args.value, log, exits: [] };
  const outcome = await runSteps(steps).then(
    (reported) => ({ exit: 0 as const, reported }),
    (error: unknown) => ({ exit: exitOf(error, log), reported: null }),
  );
  await cleanUp(steps);
  if (outcome.reported !== null) {
    log(30, 'grading.report', outcome.reported);
  }
  return outcome.exit;
};

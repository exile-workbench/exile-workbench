// useJobRuns (S15a R24): the opened job's run rows: the newest page, the older ones asked for, and the page that could not be read. A newest page read again joins the rows held.
import { JobRunsAnswerSchema, type JobRunRow } from '@exile-workbench/contracts';
import { ref, type Ref } from 'vue';
import { readErrorText, type hubRead } from '../../shell/api.ts';

const RUNS_PAGE = 20;

export const errorOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const jobPath = (name: string, action: string): string =>
  `/jobs/${encodeURIComponent(name)}/${action}`;

type Runs = { readonly job: string; readonly rows: readonly JobRunRow[]; readonly more: boolean };
type RunsFailure = { readonly text: string; readonly before: number | undefined };

const unseen = (held: Runs, page: readonly JobRunRow[]): readonly JobRunRow[] => {
  const fresh = new Set(page.map((run) => run.id));
  return held.rows.filter((run) => !fresh.has(run.id));
};
// The newest page read again says nothing about the oldest one held.
const withNewest = (held: Runs, page: readonly JobRunRow[]): Runs => {
  const kept = unseen(held, page);
  const more = kept.length > 0 ? held.more : page.length === RUNS_PAGE;
  return { ...held, rows: [...page, ...kept], more };
};
const withOlder = (held: Runs, page: readonly JobRunRow[]): Runs => ({
  ...held,
  rows: [...unseen(held, page), ...page],
  more: page.length === RUNS_PAGE,
});

export const useJobRuns = (
  read: typeof hubRead,
  open: Readonly<Ref<string | null>>,
): {
  readonly runs: Ref<Runs | null>;
  readonly runsFailure: Ref<RunsFailure | null>;
  readonly runsBusy: Ref<boolean>;
  /** The page before the run `before`, the newest with none. */
  readonly fetchRuns: (name: string, before: number | undefined) => void;
  readonly older: () => void;
  readonly dropRuns: () => void;
} => {
  const runs = ref<Runs | null>(null);
  /** The opened row's page of runs that could not be read, null when the last one was. */
  const runsFailure = ref<RunsFailure | null>(null);
  const runsBusy = ref(false);

  const loadRuns = async (name: string, before: number | undefined): Promise<void> => {
    const query = before === undefined ? '' : `&before=${String(before)}`;
    const r = await read(
      `${jobPath(name, 'runs')}?limit=${String(RUNS_PAGE)}${query}`,
      JobRunsAnswerSchema,
    );
    if (open.value !== name) {
      return;
    }
    if (r.kind !== 'ok') {
      runsFailure.value = { text: readErrorText(r), before };
      return;
    }
    runsFailure.value = null;
    const held = runs.value?.job === name ? runs.value : { job: name, rows: [], more: true };
    runs.value =
      before === undefined ? withNewest(held, r.value.runs) : withOlder(held, r.value.runs);
  };

  const fetchRuns = (name: string, before: number | undefined): void => {
    runsBusy.value = true;
    loadRuns(name, before)
      .catch((error: unknown) => {
        runsFailure.value = { text: errorOf(error), before };
      })
      .finally(() => {
        runsBusy.value = false;
      });
  };

  const older = (): void => {
    const page = runs.value;
    const oldest = page?.rows.at(-1);
    if (page !== null && oldest !== undefined) {
      fetchRuns(page.job, oldest.id);
    }
  };

  const dropRuns = (): void => {
    runs.value = null;
    runsFailure.value = null;
  };
  return { runs, runsFailure, runsBusy, fetchRuns, older, dropRuns };
};

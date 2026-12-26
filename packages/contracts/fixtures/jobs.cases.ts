// The jobs family's schema cases (S10 R1, R20, R21, R22): the hand-written jobs/jobs-answer.json, jobs/runs-answer.json
// and jobs/requests.json, one passing fixture per schema and the mutations each must refuse.
import { parseWith } from '../src/common/parse.ts';
import {
  JobRunAnswerSchema,
  JobRunBodySchema,
  JobRunRowSchema,
  JobRunsAnswerSchema,
  JobRunsQuerySchema,
  JobsAnswerSchema,
  JobStopAnswerSchema,
  JobViewSchema,
} from '../src/jobs/jobs.ts';
import { WorkerRowSchema } from '../src/jobs/worker-row.ts';
import type { MutationRow, PathKey, SchemaCase } from './mutate.ts';

const JOBS = 'packages/contracts/fixtures/jobs/jobs-answer.json';
const RUNS = 'packages/contracts/fixtures/jobs/runs-answer.json';
const REQUESTS = 'packages/contracts/fixtures/jobs/requests.json';

const deleteRow = (fixture: string, path: readonly PathKey[]): MutationRow => ({
  fixture,
  label: `delete ${path.join('.')}`,
  path,
  op: 'delete',
});

const setRow = (fixture: string, path: readonly PathKey[], value: unknown): MutationRow => ({
  fixture,
  label: `${path.join('.')} ${JSON.stringify(value)}`,
  path,
  op: 'set',
  value,
});

export const workerRowCase: SchemaCase = {
  name: 'WorkerRow',
  schema: WorkerRowSchema,
  parse: (raw) => parseWith(WorkerRowSchema, 'WorkerRow', raw),
  fixtures: [
    { file: `${JOBS}#/jobs/0/status`, label: 'in-process' },
    { file: `${JOBS}#/jobs/1/status`, label: 'child' },
  ],
  mutations: [
    setRow('child', ['kind'], 'other'),
    setRow('child', ['progress', 'n'], -1),
    setRow('child', ['progress', 'm'], 1.5),
    setRow('child', ['progress', 'extra'], 1),
    deleteRow('child', ['kind']),
    deleteRow('child', ['progress']),
    setRow('in-process', ['extra'], 1),
  ],
} as const;

export const jobRunRowCase: SchemaCase = {
  name: 'JobRunRow',
  schema: JobRunRowSchema,
  parse: (raw) => parseWith(JobRunRowSchema, 'JobRunRow', raw),
  fixtures: [
    { file: `${RUNS}#/runs/0`, label: 'changed' },
    { file: `${RUNS}#/runs/1`, label: 'yielded' },
  ],
  mutations: [
    setRow('changed', ['outcome'], 'unchanged'),
    setRow('yielded', ['stoppedBy'], 'crash'),
    setRow('changed', ['trigger'], 'manual'),
    setRow('changed', ['exitCode'], 1.5),
    setRow('changed', ['game'], 'poe3'),
    deleteRow('changed', ['logTail']),
    deleteRow('yielded', ['exitCode']),
    setRow('changed', ['extra'], 1),
  ],
} as const;

export const jobViewCase: SchemaCase = {
  name: 'JobView',
  schema: JobViewSchema,
  parse: (raw) => parseWith(JobViewSchema, 'JobView', raw),
  fixtures: [
    { file: `${JOBS}#/jobs/0`, label: 'ninja' },
    { file: `${JOBS}#/jobs/1`, label: 'backup' },
  ],
  mutations: [
    deleteRow('backup', ['owner']),
    deleteRow('ninja', ['last']),
    setRow('backup', ['last', 'outcome'], 'bogus'),
    setRow('backup', ['status', 'kind'], 'other'),
    setRow('backup', ['extra'], 1),
  ],
} as const;

export const jobsAnswerCase: SchemaCase = {
  name: 'JobsAnswer',
  schema: JobsAnswerSchema,
  parse: (raw) => parseWith(JobsAnswerSchema, 'JobsAnswer', raw),
  fixtures: [{ file: JOBS, label: 'jobs' }],
  mutations: [
    setRow('jobs', ['ok'], false),
    deleteRow('jobs', ['jobs']),
    setRow('jobs', ['jobs', 1, 'last', 'stoppedBy'], 'crash'),
    setRow('jobs', ['extra'], 1),
  ],
} as const;

export const jobRunsQueryCase: SchemaCase = {
  name: 'JobRunsQuery',
  schema: JobRunsQuerySchema,
  parse: (raw) => parseWith(JobRunsQuerySchema, 'JobRunsQuery', raw),
  fixtures: [{ file: `${REQUESTS}#/runsQuery`, label: 'query' }],
  mutations: [
    setRow('query', ['limit'], '0'),
    setRow('query', ['limit'], '101'),
    setRow('query', ['limit'], 'x'),
    setRow('query', ['before'], '0'),
    setRow('query', ['x'], '1'),
  ],
} as const;

export const jobRunsAnswerCase: SchemaCase = {
  name: 'JobRunsAnswer',
  schema: JobRunsAnswerSchema,
  parse: (raw) => parseWith(JobRunsAnswerSchema, 'JobRunsAnswer', raw),
  fixtures: [{ file: RUNS, label: 'runs' }],
  mutations: [
    setRow('runs', ['ok'], false),
    setRow('runs', ['runs', 0, 'outcome'], 'bogus'),
    setRow('runs', ['extra'], 1),
  ],
} as const;

export const jobRunBodyCase: SchemaCase = {
  name: 'JobRunBody',
  schema: JobRunBodySchema,
  parse: (raw) => parseWith(JobRunBodySchema, 'JobRunBody', raw),
  fixtures: [{ file: `${REQUESTS}#/runBody`, label: 'body' }],
  mutations: [setRow('body', ['force'], 'yes'), setRow('body', ['extra'], 1)],
} as const;

export const jobRunAnswerCase: SchemaCase = {
  name: 'JobRunAnswer',
  schema: JobRunAnswerSchema,
  parse: (raw) => parseWith(JobRunAnswerSchema, 'JobRunAnswer', raw),
  fixtures: [{ file: `${REQUESTS}#/runAnswer`, label: 'run answer' }],
  mutations: [
    setRow('run answer', ['run'], 'running'),
    setRow('run answer', ['ok'], false),
    setRow('run answer', ['extra'], 1),
  ],
} as const;

export const jobStopAnswerCase: SchemaCase = {
  name: 'JobStopAnswer',
  schema: JobStopAnswerSchema,
  parse: (raw) => parseWith(JobStopAnswerSchema, 'JobStopAnswer', raw),
  fixtures: [{ file: `${REQUESTS}#/stopAnswer`, label: 'stop answer' }],
  mutations: [setRow('stop answer', ['ok'], false), setRow('stop answer', ['extra'], 1)],
} as const;

export const jobsCases: readonly SchemaCase[] = [
  workerRowCase,
  jobRunRowCase,
  jobViewCase,
  jobsAnswerCase,
  jobRunsQueryCase,
  jobRunsAnswerCase,
  jobRunBodyCase,
  jobRunAnswerCase,
  jobStopAnswerCase,
] as const;
